import { expect, test } from "bun:test";
import { join } from "node:path";
import type { query as sdkQuery } from "@anthropic-ai/claude-agent-sdk";
import { claudeDriver } from "../src/core/claude.ts";
import { toolTitle } from "../src/core/claude-results.ts";
import type { DriverContext, DriverOutput } from "../src/core/driver.ts";
import { checkAnswers, questionsFrom, toolAnswers } from "../src/core/questions.ts";
import { tempDir } from "./support/harness.ts";

/** A Claude Code that keeps the options it was started with and waits to be closed. */
function recorded(seen: { options?: any }) {
  return ((params: { options: unknown }) => {
    seen.options = params.options;
    let closed = false;
    const gen = (async function* (): AsyncGenerator<never> {
      while (!closed) await Bun.sleep(5);
      yield* [];
    })();
    return Object.assign(gen, {
      close: () => {
        closed = true;
      },
      interrupt: async () => {},
      getContextUsage: async () => Promise.reject(new Error("not in tests")),
    });
  }) as unknown as typeof sdkQuery;
}

// AskUserQuestionInput, as sdk-tools.d.ts types it.
const INPUT = {
  questions: [
    {
      question: "Which colour do you prefer?",
      header: "Colour",
      options: [
        { label: "Blue", description: "calm" },
        { label: "Red", description: "loud" },
      ],
      multiSelect: false,
    },
    {
      question: "Which sizes?",
      header: "Sizes",
      options: [
        { label: "S", description: "small" },
        { label: "M", description: "medium" },
        { label: "L", description: "large" },
      ],
      multiSelect: true,
    },
  ],
};

function driverIn(dir: string, worker: boolean, mode?: string) {
  const out: DriverOutput[] = [];
  const seen: { options?: any } = {};
  const ctx: DriverContext = {
    session: "s1",
    agent: "a1",
    cwd: worker ? "/srv/app" : dir,
    blobs: dir,
    chosen: mode ? { mode } : {},
    remember() {},
    emit: (o) => void out.push(o),
    ...(worker
      ? {
          worker: {
            name: "box",
            os: "linux",
            shell: "sh",
            scratch: join(dir, "scratch"),
            reach: "all" as const,
            call: async () => ({ ok: true, text: "" }),
          },
        }
      : {}),
  };
  const driver = claudeDriver(ctx, { keepApiKey: false, query: recorded(seen) });
  driver.prompt("go");
  return { out, seen, driver };
}

async function asked(d: ReturnType<typeof driverIn>, signal = new AbortController().signal) {
  const end = Date.now() + 2000;
  while (!d.seen.options && Date.now() < end) await Bun.sleep(5);
  const result = d.seen.options.canUseTool("AskUserQuestion", INPUT, { signal, toolUseID: "Q1" });
  await Bun.sleep(5);
  return { result, ask: d.out.find((o) => o.type === "asked") as Extract<DriverOutput, { type: "asked" }> };
}

for (const [where, worker, mode] of [
  ["a local session", false, undefined],
  ["a local session in bypass mode", false, "bypassPermissions"],
  ["a session on another computer", true, undefined],
  ["a session on another computer in plan mode", true, "plan"],
] as const) {
  test(`in ${where} the agent's questions go to the people and the answers back as the tool's input`, async () => {
    using dir = tempDir();
    const d = driverIn(dir.path, worker, mode);
    const { result, ask } = await asked(d);
    expect(ask).toMatchObject({
      type: "asked",
      call: "Q1",
      title: "Which colour do you prefer?",
      choices: [{ id: "dismiss", label: "Dismiss", kind: "reject" }],
      questions: INPUT.questions,
    });
    d.driver.answer(ask.ask, "answer", [{ picked: ["Red"] }, { picked: ["S", "L"], other: "XL" }]);
    expect(await result).toEqual({
      behavior: "allow",
      updatedInput: {
        ...INPUT,
        answers: { "Which colour do you prefer?": "Red", "Which sizes?": "S, L, XL" },
      },
    });
    await d.driver.stop();
  });
}

test("dismissed questions read as unanswered to the agent, and a cancel denies as for any ask", async () => {
  using dir = tempDir();
  const d = driverIn(dir.path, false);
  const first = await asked(d);
  d.driver.answer(first.ask.ask, "dismiss");
  expect(await first.result).toEqual({
    behavior: "allow",
    updatedInput: {
      ...INPUT,
      answers: { "Which colour do you prefer?": "[No preference]", "Which sizes?": "[No preference]" },
    },
  });
  d.out.length = 0;
  const stop = new AbortController();
  const second = await asked(d, stop.signal);
  stop.abort();
  expect(await second.result).toEqual({ behavior: "deny", message: "The user cancelled." });
  await d.driver.stop();
});

test("answers are checked against the questions", () => {
  const qs = questionsFrom(INPUT)!;
  expect(checkAnswers(qs, [{ picked: ["Blue"] }, { picked: ["M"] }])).toEqual([
    { picked: ["Blue"] },
    { picked: ["M"] },
  ]);
  expect(checkAnswers(qs, [{ picked: [], other: " teal " }, { picked: ["M"] }])).toEqual([
    { picked: [], other: "teal" },
    { picked: ["M"] },
  ]);
  expect(checkAnswers(qs, [{ picked: ["Blue"] }])).toBe("answers needs one answer per question (2)");
  expect(checkAnswers(qs, [{ picked: ["Green"] }, { picked: ["M"] }])).toBe(
    'Green is not an option of "Which colour do you prefer?"',
  );
  expect(checkAnswers(qs, [{ picked: ["Blue", "Red"] }, { picked: ["M"] }])).toBe(
    '"Which colour do you prefer?" takes one answer',
  );
  expect(checkAnswers(qs, [{ picked: [] }, { picked: ["M"] }])).toBe('"Which colour do you prefer?" has no answer');
  expect(checkAnswers(qs, [{ picked: ["Blue"] }, { picked: ["M"], other: "x".repeat(2001) }])).toBe(
    "an answer is at most 2000 characters",
  );
  expect(toolAnswers(qs, [{ picked: ["Blue"] }, { picked: ["S", "M"] }])).toEqual({
    "Which colour do you prefer?": "Blue",
    "Which sizes?": "S, M",
  });
  expect(questionsFrom({ questions: [] })).toBeUndefined();
  expect(toolTitle("AskUserQuestion", INPUT, "/")).toBe("asks: Which colour do you prefer?  +1");
  expect(toolTitle("TaskCreate", { subject: "Fix the build", description: "long words" }, "/")).toBe(
    "TaskCreate: Fix the build",
  );
  expect(toolTitle("SendMessage", { to: "researcher", message: "hi" }, "/")).toBe("SendMessage to researcher");
  expect(toolTitle("TodoWrite", { todos: [{ status: "completed" }, { status: "pending" }] }, "/")).toBe(
    "todos  1 of 2 done",
  );
});
