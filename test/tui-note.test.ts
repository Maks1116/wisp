import { expect, test } from "bun:test";
import type { Device } from "../src/protocol.ts";
import { devicesArrived } from "../src/tui/devices.ts";
import { noteArrived } from "../src/tui/note.ts";
import type { State } from "../src/tui/state.ts";
import { opened, session, shot, testState } from "./support/tui.ts";
import { fakeBackend, press, send, typeText } from "./support/tui-pickers.ts";

const NOTE = { text: "Work only in the app folder.\nAsk before installing anything.\nThanks!", version: "v1" };

const panelOf = (state: State) => state.panel;

function guest(): State {
  const state = testState(90, 16);
  state.local = false;
  state.reach = "own";
  state.core = "paws";
  state.device = { id: "me1", name: "anns-pc" };
  return state;
}

test("a guest's note is one line at the top of a new session or a notice over an open one, n reads it whole, and a changed note shows again", async () => {
  const state = guest();
  const { backend } = fakeBackend(state);
  noteArrived(state, NOTE);
  expect(state.notice).toBeUndefined();
  const s = shot(state);
  expect(s.text).toMatchSnapshot();
  expect(s.line(0)).toContain("note from paws   Work only in the app folder.   n - read");
  expect(await send(state, backend, press("n", { text: "n" }))).toEqual([]);
  expect(state.panel?.title).toBe("note from paws");
  expect(state.panel?.rows?.map((r) => r.label)).toEqual([
    "Work only in the app folder.",
    "Ask before installing anything.",
    "Thanks!",
  ]);
  expect(shot(state).text).toMatchSnapshot();
  await send(state, backend, press("escape"));
  expect(state.panel).toBeUndefined();
  await typeText(state, backend, "n");
  expect(state.editor.text).toBe("n");
  state.editor = { text: "", cursor: 0 };
  expect(shot(state).line(0)).toEndWith("Work only in the app folder.");

  opened(state, session("s1", "C:\\proj", "tidy", 1));
  noteArrived(state, NOTE);
  expect(state.notice).toBeUndefined();
  noteArrived(state, { text: "Back at six.\nThe key is under the mat.", version: "v2" });
  expect(state.notice).toMatchObject({ text: "note from paws   Back at six.", detail: "n - read" });
  expect(shot(state).text.split("\n").at(-1)).toContain("note from paws   Back at six.   n - read");
  await send(state, backend, press("n", { text: "n" }));
  expect(state.panel?.rows?.map((r) => r.label)).toEqual(["Back at six.", "The key is under the mat."]);
  expect(state.notice).toBeUndefined();
  await send(state, backend, press("escape"));
  noteArrived(state, { text: "One line.", version: "v3" });
  expect(state.notice).toMatchObject({ text: "note from paws   One line." });
  expect(state.notice?.detail).toBeUndefined();
  noteArrived(state, undefined);
  state.open = undefined;
  expect(shot(state).line(0)).not.toContain("note from");
});

test("a guest keeps /note while a note exists, and the first line is cut to the width", async () => {
  const state = guest();
  const { backend } = fakeBackend(state);
  await typeText(state, backend, "/no");
  expect(state.panel?.rows?.map((r) => r.label)).not.toContain("/note");
  state.panel = undefined;
  state.editor = { text: "", cursor: 0 };
  noteArrived(state, { text: `${"long words ".repeat(20)}\nmore`, version: "v3" });
  state.noteRead = "v3";
  state.notice = undefined;
  const top = shot(state).line(0);
  expect(top).toEndWith("…");
  expect(top.length).toBeLessThanOrEqual(90);
  await typeText(state, backend, "/note");
  expect(panelOf(state)?.rows?.map((r) => r.label)).toContain("/note");
  await send(state, backend, press("enter"));
  expect(panelOf(state)?.kind).toBe("note");
});

test("at the computer that runs Claude /note writes the note for every guest in the prompt box", async () => {
  const state = testState(90, 16);
  state.notes = { type: "notes", general: "Old", devices: {} };
  state.editor = { text: "a draft", cursor: 7 };
  const { backend } = fakeBackend(state);
  state.editor = { text: "/note", cursor: 5 };
  expect(await send(state, backend, press("enter"))).toEqual([]);
  expect(state.editor.text).toBe("Old");
  await typeText(state, backend, " news");
  await send(state, backend, press("enter"));
  await typeText(state, backend, "/x @y");
  expect(state.panel).toBeUndefined();
  expect(shot(state).text).toMatchSnapshot();
  expect(await send(state, backend, press("s", { ctrl: true }))).toEqual([{ kind: "note", text: "Old news\n/x @y" }]);
  expect(state.noteEdit).toBeUndefined();
  state.editor = { text: "/note", cursor: 5 };
  await send(state, backend, press("enter"));
  await send(state, backend, press("backspace"));
  expect(await send(state, backend, press("escape"))).toEqual([]);
  expect(state.noteEdit).toBeUndefined();
  expect(state.editor.text).toBe("");
});

test("on the devices screen a guest's row marks its note, and n writes it", async () => {
  const state = testState(110, 20);
  const { backend } = fakeBackend(state);
  const now = state.now;
  const devices: Device[] = [
    { id: "aaa", key: "11".repeat(32), name: "ann", added: now, approver: false, reach: "own", connected: true },
    { id: "bbb", key: "22".repeat(32), name: "laptop", added: now, approver: true, connected: false },
  ];
  state.devicesView = { top: 0 };
  state.notes = { type: "notes", devices: { aaa: "Ann only" } };
  devicesArrived(state, devices, []);
  state.devicesView!.selected = "device.aaa";
  const s = shot(state).text;
  expect(s).toContain("ann               connected   guest   note\n");
  expect(s.split("\n").at(-1)).toContain("n - note");
  state.devicesView!.selected = "device.bbb";
  expect(shot(state).text.split("\n").at(-1)).not.toContain("n - note");
  expect(await send(state, backend, press("n", { text: "n" }))).toEqual([]);
  expect(state.noteEdit).toBeUndefined();
  state.devicesView!.selected = "device.aaa";
  await send(state, backend, press("n", { text: "n" }));
  expect(state.noteEdit).toMatchObject({ device: "aaa", name: "ann" });
  expect(state.editor.text).toBe("Ann only");
  expect(shot(state).text).toContain("Note for ann   ctrl+s - save   escape - cancel");
  const effects = await send(state, backend, press("s", { ctrl: true }));
  expect(effects).toContainEqual({ kind: "note", device: "aaa", text: "Ann only" });
  expect(state.devicesView).toBeDefined();
});

test("on the devices screen p picks a guest's accounts in order, and the row and the guests' row show them", async () => {
  const state = testState(110, 22);
  const { backend } = fakeBackend(state);
  const now = state.now;
  state.profiles = [
    { id: "default", available: true },
    { id: "work", label: "Work", available: true },
    { id: "old", available: false },
  ];
  const devices: Device[] = [
    { id: "aaa", key: "11".repeat(32), name: "ann", added: now, approver: false, reach: "own", connected: true },
  ];
  state.devicesView = { top: 0 };
  state.guestAccounts = { type: "guest_accounts", general: ["work"], devices: { aaa: ["old", "default"] } };
  devicesArrived(state, devices, []);
  state.devicesView!.selected = "device.aaa";
  let s = shot(state).text;
  expect(s).toContain("ann               connected   guest   acc 3 (signed out) > acc 1\n");
  expect(s).toContain("accounts for guests   Work\n");
  expect(s.split("\n").at(-1)).toContain("p - accounts");
  await send(state, backend, press("p", { text: "p" }));
  expect(state.devicesView!.accounts?.rows).toEqual([
    { id: "old", on: true },
    { id: "default", on: true },
    { id: "work", on: false },
  ]);
  await send(state, backend, press("space", { text: " " }));
  await send(state, backend, press("down"));
  await send(state, backend, press("down"));
  await send(state, backend, press("space", { text: " " }));
  await send(state, backend, press("up", { shift: true }));
  s = shot(state).text;
  expect(s).toMatchSnapshot();
  expect(await send(state, backend, press("enter"))).toEqual([
    { kind: "guestAccounts", device: "aaa", profiles: ["work", "default"] },
  ]);
  expect(state.devicesView!.accounts).toBeUndefined();
  state.devicesView!.selected = "guestAccounts";
  await send(state, backend, press("enter"));
  expect(state.devicesView!.accounts?.rows[0]).toEqual({ id: "work", on: true });
  await send(state, backend, press("escape"));
  expect(state.devicesView!.accounts).toBeUndefined();
});
