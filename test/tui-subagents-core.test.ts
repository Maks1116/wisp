import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { connect } from "../src/client/connection.ts";
import { type Item, runningSubagents, type Subagent } from "../src/client/transcript.ts";
import { handle } from "../src/tui/input.ts";
import { key } from "../src/tui/keys.ts";
import { startLinks } from "../src/tui/links.ts";
import { overviewRows } from "../src/tui/overview.ts";
import { initialState, openQuestion, type State } from "../src/tui/state.ts";
import { type FakeCore, startFake, tempDir } from "./support/harness.ts";
import { shot, testSettings } from "./support/tui.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;
const stops: (() => void)[] = [];
afterEach(async () => {
  for (const s of stops.splice(0)) s();
  await fake?.core.stop();
  dir?.[Symbol.dispose]();
});

async function until(check: () => boolean, ms = 6000) {
  for (const end = Date.now() + ms; !check(); await Bun.sleep(5)) if (Date.now() > end) throw new Error("timed out");
}

const subs = (items: Item[]): Subagent[] =>
  items.flatMap((i) => {
    if (i.kind === "subagent") return [i, ...subs(i.items)];
    if (i.kind === "tool") return subs(i.children);
    return [];
  });

async function ui(changed: (state: State) => void = () => {}) {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"));
  const state = initialState(testSettings(), { width: 100, height: 40 }, dir.path, dir.path);
  const links = startLinks(state, { connect: () => connect(fake!.socket, "test ui"), changed: () => changed(state) });
  stops.push(() => links.stop());
  await until(() => state.connection.state === "connected");
  const ask = async (text: string) => {
    await links.run({ kind: "prompt", session: state.open, cwd: dir.path, text });
    await until(() => !!state.open && !!state.views.get(state.open)?.transcript.turns.length);
  };
  const view = () => state.views.get(state.open!)!.transcript;
  return { state, links, ask, view };
}

test("parallel subagents from a real core each fill their own block, and end done", async () => {
  const { ask, view } = await ui();
  await ask("agents 3 2");
  await until(() => !!view().turns[0]?.ended);
  const all = subs(view().turns[0]!.items);
  expect(all.map((s) => [s.id, s.ended?.outcome])).toEqual([
    ["sa1.0", "completed"],
    ["sa1.1", "completed"],
    ["sa1.2", "completed"],
  ]);
  for (const s of all) expect(s.items.filter((i) => i.kind === "message")).toHaveLength(2);
});

test("a nested subagent from a real core sits inside its parent", async () => {
  const { ask, view } = await ui();
  await ask("agents-nested");
  await until(() => !!view().turns[0]?.ended);
  const [outer] = subs(view().turns[0]!.items);
  expect(subs(outer!.items).length).toBe(1);
});

test("a subagent's question is answered without expanding it, and its turn goes on", async () => {
  const { state, links, ask, view } = await ui();
  await ask("agents-ask");
  await until(() => !!openQuestion(state.views.get(state.open!)));
  const q = openQuestion(state.views.get(state.open!))!;
  expect(q.subagent).toBeDefined();
  expect(shot(state as State).text).toContain("asked by the subagent");
  await links.run({ kind: "answer", session: state.open!, ask: q.ask, choice: "allow" });
  await until(() => !!view().turns[0]?.ended);
  expect(openQuestion(state.views.get(state.open!))).toBeUndefined();
});

test("failed and stopped subagents say so", async () => {
  const { state, links, ask, view } = await ui();
  await ask("agents-fail");
  await until(() => !!view().turns[0]?.ended);
  expect(subs(view().turns[0]!.items).some((s) => s.ended?.outcome === "failed")).toBe(true);
  await links.run({ kind: "prompt", session: state.open, cwd: dir.path, text: "agents-hang" });
  await until(() => view().turns.length === 2 && runningSubagents(view().turns[1]!.items).length > 0);
  await links.run({ kind: "cancel", session: state.open! });
  await until(() => !!view().turns[1]?.ended && subs(view().turns[1]!.items).every((s) => !!s.ended));
  expect(subs(view().turns[1]!.items).some((s) => s.ended?.outcome === "stopped")).toBe(true);
});

test("a background subagent reports into its own block after its turn ended", async () => {
  const { ask, view } = await ui();
  await ask("agents-background");
  await until(() => view().turns.length >= 2 && !!view().turns.at(-1)!.ended, 8000);
  const [bg] = subs(view().turns[0]!.items);
  expect(bg!.background).toBe(true);
  expect(bg!.ended?.outcome).toBe("completed");
  expect(subs(view().turns.at(-1)!.items)).toEqual([]);
});

const keyed = (state: State, name: string, mods: Record<string, boolean> = {}) =>
  handle(state, { type: "key", key: key(name, mods) });

test("the overview lists a real core's parallel subagents, and nested ones under their parent", async () => {
  const { state, ask, view } = await ui();
  await ask("agents 3 2");
  await until(() => overviewRows(state.views.get(state.open!)).length === 3);
  keyed(state, "s", { alt: true });
  expect(state.panel?.kind).toBe("subagents");
  await until(() => !!view().turns[0]?.ended);
  expect(overviewRows(state.views.get(state.open!)).map((r) => [r.sub.id, r.depth, r.sub.ended?.outcome])).toEqual([
    ["sa1.0", 0, "completed"],
    ["sa1.1", 0, "completed"],
    ["sa1.2", 0, "completed"],
  ]);
  keyed(state, "escape");
  await ask("agents-nested");
  await until(() => view().turns.length === 2 && !!view().turns[1]!.ended);
  expect(overviewRows(state.views.get(state.open!)).map((r) => r.depth)).toEqual([0, 1]);
});

test("a real core's subagent question comes first in the overview and is answered from it", async () => {
  const { state, links, ask, view } = await ui();
  await ask("agents-ask");
  await until(() => !!overviewRows(state.views.get(state.open!))[0]?.question);
  keyed(state, "s", { alt: true });
  for (const effect of keyed(state, "y")) await links.run(effect);
  await until(() => !!view().turns[0]?.ended);
  expect(state.panel?.kind).toBe("subagents");
  expect(overviewRows(state.views.get(state.open!)).every((r) => !r.question)).toBe(true);
});

test("a background subagent that outlived its turn is listed while it runs", async () => {
  const seen: unknown[] = [];
  const { ask, view } = await ui((state) => {
    const v = state.open ? state.views.get(state.open) : undefined;
    if (v?.transcript.turns[0]?.ended && v.transcript.turns.length === 1)
      seen.push(...overviewRows(v).map((r) => [r.sub.background, !!r.sub.ended, r.ended]));
  });
  await ask("agents-background");
  await until(() => view().turns.length >= 2 && !!view().turns.at(-1)!.ended, 8000);
  expect(seen[0]).toEqual([true, false, true]);
});
