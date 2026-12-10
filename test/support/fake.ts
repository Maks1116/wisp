import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import type { Driver, DriverContext, DriverFactory, DriverOutput } from "../../src/core/driver.ts";
import type { LimitWindow, Usage } from "../../src/protocol.ts";

export const USAGE: Usage = { input: 3, output: 5, cacheRead: 100, cacheWrite: 0, costUsd: 0.001, durationMs: 20 };
export const LIMITS: LimitWindow[] = [
  { name: "five_hour", usedPercent: 28, resetsAt: 1796946000000 },
  { name: "seven_day", usedPercent: 34, resetsAt: 1797213600000 },
];

/**
 * Scripted by the prompt's text:
 * `hello` streams "Hello" in two deltas; `write` asks to write hello.txt and obeys the answer;
 * `nested` runs a subagent tool; `hang` streams then waits for cancel; `die` dies mid-turn; `count N` says
 * N messages; `image` returns a PNG from a tool; `context` reports context use; `limits` reports limits;
 * `denied` has a tool call refused by a rule; `titled X` answers and then suggests the title X.
 */
export function fakeDriver(ctx: DriverContext): Driver & { stopped: boolean; ctx: DriverContext } {
  let started = false;
  let turn = 0;
  let onAnswer: ((choice: string) => void) | undefined;
  let onCancel: (() => void) | undefined;
  const emit = (out: DriverOutput) => {
    if (!driver.stopped) ctx.emit(out);
  };
  const end = (reason: "completed" | "cancelled") => {
    onAnswer = onCancel = undefined;
    emit({ type: "turn_ended", reason, usage: USAGE });
    emit({ type: "agent_state", state: "ready" });
  };

  async function play(text: string, n: number) {
    await tick();
    if (!started) {
      started = true;
      emit({ type: "agent_state", state: "starting" });
      ctx.remember(`fake-${ctx.session}`);
      emit({ type: "agent_model", model: "fake-1" });
      await tick();
    }
    emit({ type: "agent_state", state: "working" });
    onCancel = () => end("cancelled");
    const [word, arg] = text.trim().split(/\s+/);
    switch (word) {
      case "hello":
        emit({ type: "delta", id: `m${n}`, kind: "message", text: "Hel" });
        await tick();
        emit({ type: "delta", id: `m${n}`, kind: "message", text: "lo" });
        await tick();
        emit({ type: "message", id: `m${n}`, text: "Hello" });
        return end("completed");
      case "write": {
        const call = `c${n}`;
        emit({ type: "tool_call", call, name: "Write", title: "Write hello.txt", input: { file_path: "hello.txt" } });
        onAnswer = (choice) => {
          onAnswer = undefined;
          const ok = choice !== "reject";
          emit({ type: "tool_result", call, ok, text: ok ? "wrote hello.txt" : "rejected" });
          emit({ type: "message", id: `m${n}`, text: ok ? "Done." : "Not written." });
          end("completed");
        };
        emit({
          type: "asked",
          ask: `q${n}`,
          call,
          title: "Write hello.txt",
          choices: [
            { id: "allow", label: "Allow", kind: "allow" },
            { id: "allow_always", label: "Always allow", kind: "allow_always" },
            { id: "reject", label: "Reject", kind: "reject" },
          ],
        });
        return;
      }
      case "nested": {
        const call = `t${n}`;
        emit({ type: "tool_call", call, name: "Agent", title: "Agent: look around", input: {} });
        emit({ type: "thinking", id: `k${n}`, text: "hmm", parent: call });
        emit({ type: "delta", id: `s${n}`, kind: "message", text: "found ", parent: call });
        await tick();
        emit({ type: "delta", id: `s${n}`, kind: "message", text: "it", parent: call });
        emit({ type: "message", id: `s${n}`, text: "found it", parent: call });
        emit({ type: "tool_result", call, ok: true, text: "found it" });
        emit({ type: "message", id: `m${n}`, text: "It is there." });
        return end("completed");
      }
      case "count":
        for (let i = 0; i < Number(arg); i++) {
          emit({ type: "message", id: `m${n}.${i}`, text: String(i) });
          if (i % 7 === 0) await tick();
        }
        return end("completed");
      case "image": {
        const call = `c${n}`;
        emit({ type: "tool_call", call, name: "Read", title: "Read dot.png", input: { file_path: "dot.png" } });
        mkdirSync(ctx.blobs, { recursive: true });
        const path = join(ctx.blobs, `${call}-0.png`);
        writeFileSync(path, tinyPng());
        emit({ type: "tool_result", call, ok: true, text: "", images: [{ path, mime: "image/png", width: 2, height: 2 }] });
        return end("completed");
      }
      case "denied": {
        const call = `c${n}`;
        emit({ type: "tool_call", call, name: "Bash", title: "Bash: rm -rf build", input: { command: "rm -rf build" } });
        emit({ type: "tool_result", call, ok: false, text: "Permission to use Bash has been denied.", denied: { reason: "Bash(rm:*) is denied" } });
        return end("completed");
      }
      case "titled":
        emit({ type: "message", id: `m${n}`, text: "Sure." });
        end("completed");
        return emit({ type: "title", title: text.trim().split(/\s+/).slice(1).join(" ") });
      case "context":
        emit({ type: "message", id: `m${n}`, text: "Measured." });
        onCancel = undefined;
        emit({ type: "turn_ended", reason: "completed", usage: USAGE });
        emit({ type: "agent_context", usedTokens: 20744, windowTokens: 1000000 });
        return emit({ type: "agent_state", state: "ready" });
      case "limits":
        emit({ type: "limits", windows: LIMITS });
        return end("completed");
      case "die":
        emit({ type: "delta", id: `m${n}`, kind: "message", text: "about to" });
        await tick();
        started = false;
        onCancel = undefined;
        emit({ type: "turn_ended", reason: "failed", message: "fake process died" });
        emit({ type: "agent_state", state: "failed", message: "fake process died" });
        return;
      case "hang":
        emit({ type: "delta", id: `m${n}`, kind: "message", text: "thinking forever" });
        return;
    }
  }

  const driver = {
    ctx,
    stopped: false,
    prompt(text: string) {
      void play(text, ++turn);
    },
    answer(_ask: string, choice: string) {
      onAnswer?.(choice);
    },
    cancel() {
      const cancel = onCancel;
      setTimeout(() => cancel?.(), 1);
    },
    async stop() {
      driver.stopped = true;
    },
  };
  return driver;
}

export function fakeFactory(): DriverFactory & { drivers: ReturnType<typeof fakeDriver>[] } {
  const drivers: ReturnType<typeof fakeDriver>[] = [];
  const factory = (_backend: string, ctx: DriverContext) => {
    const driver = fakeDriver(ctx);
    drivers.push(driver);
    return driver;
  };
  return Object.assign(factory, { drivers });
}

function tick(): Promise<void> {
  return new Promise((r) => setTimeout(r, 1));
}

/** A valid 2×2 RGB PNG: red, green / blue, white. */
export function tinyPng(): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(4 + body.length + 4);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(Bun.hash.crc32(body), 4 + body.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(2, 0);
  header.writeUInt32BE(2, 4);
  header[8] = 8;
  header[9] = 2;
  const rows = Buffer.from([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 255]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
