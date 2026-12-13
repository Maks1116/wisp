import { afterEach, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { remoteLayer } from "../src/core/remote.ts";
import { Grid } from "../src/tui/grid.ts";
import { firstRunFlow, type FirstRunChoice } from "../src/tui/first-run-screen.ts";
import { plainFirstRun } from "../src/tui/first-run-plain.ts";
import { runJoinEffect } from "../src/tui/join-app.ts";
import { drawJoin, joinInput, joinView, type JoinView } from "../src/tui/join-view.ts";
import { handle } from "../src/tui/input.ts";
import { key } from "../src/tui/keys.ts";
import { encodeTicket } from "../src/wire/pairing.ts";
import type { JoinTarget } from "../src/worker/join.ts";
import { startFake, tempDir, type FakeCore } from "./support/harness.ts";
import { testState } from "./support/tui.ts";

const press = (name: string, mods: Record<string, boolean> = {}) => ({ type: "key" as const, key: key(name, mods) });
const TICKET = encodeTicket({ id: new Uint8Array(16), secret: new Uint8Array(32), coreKey: new Uint8Array(32), addresses: ["ws://192.0.2.1:7420/"] });
const screen = (v: JoinView, width = 90, height = 16) => {
  const grid = new Grid(width, height);
  drawJoin(v, grid, { x: 2, y: 1, width: width - 4, height: height - 2 });
  return grid.text();
};

test("the first-run screen says what wisp is and offers the ways in, joining first, and Windows has no local one", () => {
  const here = joinView(true, true, "/home/ann/project");
  expect(screen(here)).toMatchSnapshot();
  joinInput(here, press("down"));
  expect(here.selected).toBe("local");
  expect(joinInput(here, press("enter"))).toEqual({ kind: "local" });
  const windows = joinView(true, false, "C:\\Users\\ann\\project");
  expect(screen(windows)).toMatchSnapshot();
  joinInput(windows, press("down"));
  expect(joinInput(windows, press("enter"))).toEqual({ kind: "quit" });
});

test("an invite is pasted or typed in place, trimmed, and refused here when it is not one", () => {
  const v = joinView(true, false, "/p");
  joinInput(v, { type: "paste", text: `  ${TICKET.slice(0, 20)}\n${TICKET.slice(20)}  \n` });
  expect([v.step, v.editor.text]).toEqual(["ticket", TICKET]);
  expect(joinInput(v, press("enter"))).toEqual({ kind: "pair", ticket: TICKET });
  const bad = joinView(true, false, "/p");
  joinInput(bad, press("enter"));
  for (const c of "hello") joinInput(bad, press(c, { text: c } as never));
  expect(joinInput(bad, press("enter"))).toBeUndefined();
  expect(screen(bad)).toContain("that is not an invite: an invite is one line starting with wisp1:");
  expect(screen(bad)).toContain("enter - join   escape - back");
  joinInput(bad, press("escape"));
  expect(bad.step).toBe("choose");
});

test("a failed pairing stays on the screen with the invite kept, then joining asks to lend this folder", async () => {
  const v = joinView(true, false, "/home/ann/project");
  const answers: (JoinTarget | { problem: string })[] = [{ problem: "could not pair: the ticket expired" }, { core: { name: "bob" }, root: "/home/ann/project" } as JoinTarget];
  let chosen: FirstRunChoice | undefined;
  const step = firstRunFlow(v, { local: false, cwd: v.cwd, pair: async () => answers.shift()! }, () => {}, (c) => (chosen = c));
  await step({ type: "paste", text: TICKET });
  await step(press("enter"));
  expect([v.step, v.error, v.editor.text]).toEqual(["ticket", "could not pair: the ticket expired", TICKET]);
  await step(press("enter"));
  expect(v.step).toBe("lend");
  expect(screen(v)).toContain("joined bob. Lend it this folder too, so Claude can work on it?");
  expect(screen(v)).toContain("y - lend it   n - just connect");
  await step(press("n"));
  expect(chosen).toMatchObject({ kind: "joined", lend: false });
});

test("a console that cannot draw gets the same choices as numbered lines", async () => {
  const said: string[] = [];
  const lines = ["7", "1", "hello", TICKET, "y"];
  const io = { out: (t: string) => void said.push(t), line: async () => lines.shift() };
  const chosen = await plainFirstRun({ local: false, cwd: "C:\\p", pair: async () => ({ core: { name: "bob" } }) as JoinTarget }, io);
  expect(chosen).toMatchObject({ kind: "joined", lend: true });
  expect(said.join("")).toContain("  1  Join with an invite\n  2  Quit\n");
  expect(said.join("")).toContain("that is not an invite");
});

let dir: ReturnType<typeof tempDir> | undefined;
let fake: FakeCore | undefined;
afterEach(async () => {
  await fake?.core.stop();
  dir?.[Symbol.dispose]();
});

test("/join in the client pairs with a real invite and adds that computer beside the others", async () => {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"), { remote: { listen: "127.0.0.1:0" }, remoteLayer: remoteLayer() });
  const owner = await fake.client();
  const { ticket } = (await owner.request({ type: "create_ticket" })) as unknown as { ticket: string };
  const state = testState(110, 24);
  state.editor = { text: "/join", cursor: 5 };
  handle(state, press("enter"));
  expect(state.joinView?.alone).toBe(false);
  handle(state, press("enter"));
  handle(state, { type: "paste", text: ticket });
  const effects = handle(state, press("enter"));
  expect(effects).toEqual([{ kind: "pairInvite", ticket }]);
  mkdirSync(join(dir.path, "here"));
  state.joinView!.cwd = join(dir.path, "here");
  await runJoinEffect(state, effects[0] as never, () => {}, () => {});
  expect(state.joinView?.step).toBe("lend");
  const added: string[] = [];
  await runJoinEffect(state, ...(handle(state, press("n")) as [never]), () => {}, (name) => added.push(name));
  expect(added).toHaveLength(1);
  expect(state.joinView).toBeUndefined();
  expect(state.notice?.text).toBe(`joined ${added[0]}`);
}, 30_000);
