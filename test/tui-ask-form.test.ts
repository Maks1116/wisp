import { expect, test } from "bun:test";
import { handle } from "../src/tui/input.ts";
import { key } from "../src/tui/keys.ts";
import type { State } from "../src/tui/state.ts";
import { FAKE_QUESTIONS } from "./support/fake.ts";
import { feed, HOME, opened, session, shot, testState } from "./support/tui.ts";

function asking(width = 110, height = 32) {
  const state = testState(width, height);
  opened(state, session("s1", `${HOME}/Projects/wisp`, "question", 1));
  feed(state, "s1", [
    { type: "prompt", agent: "a1", text: "question" },
    {
      type: "tool_call",
      agent: "a1",
      call: "c1",
      name: "AskUserQuestion",
      title: "asks: Which colour do you prefer?  +1",
      input: {},
    },
    {
      type: "asked",
      agent: "a1",
      ask: "q1",
      call: "c1",
      title: "Which colour do you prefer?",
      choices: [{ id: "dismiss", label: "Dismiss", kind: "reject" }],
      questions: FAKE_QUESTIONS,
    },
  ]);
  return state;
}

const press = (state: State, name: string, text?: string, shift = false) =>
  handle(state, { type: "key", key: { ...key(name, text === undefined ? {} : { text }), shift } });

function type(state: State, text: string) {
  for (const c of text) press(state, c, c);
}

test("the agent's questions are a panel over the prompt: options with descriptions, another answer, then send", () => {
  const state = asking();
  const s = shot(state);
  expect(s.text).toContain("Colour  Which colour do you prefer?");
  expect(s.text).toContain("› Blue  calm and cool");
  expect(s.text).toContain("Red  loud and warm");
  expect(s.text).toContain("another answer");
  expect(s.text).toContain("enter - choose   tab - next question   esc - dismiss");
  expect(s.text).not.toContain("y Allow");
  // y, a and n are not permission keys here, and typing does not reach the prompt.
  expect(press(state, "y", "y")).toEqual([]);
  expect(state.editor.text).toBe("");
  press(state, "down");
  expect(press(state, "enter")).toEqual([]);
  expect(shot(state).text).toContain("[ ] Small  phones");
  press(state, "space");
  press(state, "down");
  press(state, "down");
  press(state, "space");
  expect(shot(state).text).toContain("[x] Large");
  press(state, "down");
  press(state, "enter");
  type(state, "Huge");
  expect(press(state, "enter")).toEqual([]);
  const send = shot(state).text;
  expect(send).toContain("Colour");
  expect(send).toContain("Small, Large, Huge");
  expect(send).toContain("enter - send");
  expect(press(state, "enter")).toEqual([
    {
      kind: "answer",
      session: "s1",
      ask: "q1",
      choice: "answer",
      answers: [{ picked: ["Red"] }, { picked: ["Small", "Large"], other: "Huge" }],
    },
  ]);
});

test("send goes back to a question with no answer, esc dismisses, and a short terminal keeps the panel", () => {
  const state = asking();
  press(state, "tab");
  press(state, "tab");
  expect(press(state, "enter")).toEqual([]);
  expect(shot(state).text).toContain("Which colour do you prefer?");
  expect(press(state, "escape")).toEqual([{ kind: "answer", session: "s1", ask: "q1", choice: "dismiss" }]);
  const short = asking(60, 12);
  const s = shot(short);
  expect(s.text).toContain("Which colour");
  expect(s.text).toContain("› Blue");
  expect(s.text).toContain("esc - dismiss");
});

test("answered questions show their answers in the conversation", () => {
  const state = asking();
  feed(state, "s1", [
    {
      type: "answered",
      agent: "a1",
      ask: "q1",
      choice: "answer",
      answers: [{ picked: ["Red"] }, { picked: ["Small"], other: "Huge" }],
    },
  ]);
  const s = shot(state).text;
  expect(s).toContain("asks: Which colour do you prefer?  +1   answered");
  expect(s).toContain("Colour  Red");
  expect(s).toContain("Sizes  Small, Huge");
  expect(s).not.toContain("another answer");
});
