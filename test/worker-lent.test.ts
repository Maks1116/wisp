import { afterEach, expect, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lentText } from "../src/core/claude-worker.ts";
import { Lent } from "../src/worker/lent.ts";
import { lendProblem, realRoot } from "../src/worker/paths.ts";
import { runTool } from "../src/worker/tools.ts";
import { ask, Rig, until } from "./support/computers.ts";
import { tempDir } from "./support/harness.ts";

let rig: Rig | undefined;
afterEach(async () => {
  await rig?.stop();
  rig = undefined;
});

/** A shared folder, another beside it, a home folder above both, and a link out of the other. */
function places(dir: string) {
  const home = join(dir, "home");
  const root = join(home, "proj");
  const other = join(home, "docs");
  mkdirSync(root, { recursive: true });
  mkdirSync(other);
  writeFileSync(join(other, "a.txt"), "in docs\n");
  writeFileSync(join(home, "secret.txt"), "the secret\n");
  symlinkSync(home, join(other, "up"));
  symlinkSync(home, join(dir, "home-link"));
  return { home: realRoot(home), root: realRoot(root), other: realRoot(other) };
}

test("a computer lends another folder only at its own word: never home, a drive or a folder holding home, links resolved", () => {
  using dir = tempDir();
  const { home, root, other } = places(dir.path);
  const lent = new Lent(root);
  const changes: string[][] = [];
  lent.onChange((f) => changes.push(f));
  expect(() => lent.add(home, root, home)).toThrow("is not lent: it is the whole home folder");
  expect(() => lent.add(join(dir.path, "home-link"), root, home)).toThrow("it is the whole home folder");
  expect(() => lent.add(dir.path, root, home)).toThrow("it holds the home folder");
  expect(() => lent.add("/", root, home)).toThrow("it is a whole drive");
  expect(() => lent.add("../nothing", root, home)).toThrow("no folder");
  expect(() => lent.add("sub", root, home)).toThrow("no folder");
  expect(lent.add("../docs", root, home)).toBe(other);
  expect(() => lent.add(other, root, home)).toThrow("is lent already");
  expect(lent.all).toEqual([root, other]);
  expect(changes).toEqual([[other]]);
  expect(lent.remove("~/docs", root, home)).toBe(true);
  expect(lent.remove(other, root, home)).toBe(false);
  expect(changes).toEqual([[other], []]);
  expect(lendProblem("C:\\", "C:\\Users\\val", "win32")).toBe("it is a whole drive");
});

test("tools reach every folder lent and nothing else, and a refusal tells the agent to ask for /add-dir", async () => {
  using dir = tempDir();
  const { home, root, other } = places(dir.path);
  const read = (roots: readonly string[], file_path: string) => runTool(roots, root, "read", { file_path });
  expect((await read([root], join(other, "a.txt"))).text).toBe(
    `${join(other, "a.txt")} is outside the shared folder ${root}: refused. The person at this computer can lend its folder with /add-dir PATH there.`,
  );
  expect(await read([root, other], join(other, "a.txt"))).toEqual({ ok: true, text: "     1\tin docs" });
  // A link inside a lent folder that leads out is still out.
  expect((await read([root, other], join(other, "up", "secret.txt"))).text).toBe(
    `${join(other, "up", "secret.txt")} is outside the folders this computer lends (${root}, ${other}): refused. The person at this computer can lend another with /add-dir PATH there.`,
  );
  expect((await read([root, other], join(home, "secret.txt"))).ok).toBe(false);
  expect(lentText([])).toContain("ask the person to lend its folder with /add-dir PATH at that computer");
  expect(lentText([other])).toContain(`The worker also lends these folders, where the tools work too: ${other}.`);
});

test("the core hears what a worker lends as the person there changes it, and the session's agent is told", async () => {
  rig = new Rig();
  const owner = await rig.start();
  const docs = join(rig.dir.path, "docs");
  mkdirSync(docs);
  let lent: Lent | undefined;
  await rig.computer(owner, "nook", "own", {}, (root) => {
    lent = new Lent(root);
    return lent;
  });
  const info = async () => (await ask(owner, { type: "core_info" })).workers[0];
  expect((await info()).folders).toBeUndefined();
  const { session } = await ask(owner, { type: "create_session", cwd: lent!.root, worker: "nook" });
  await ask(owner, { type: "agent_options", session: session.id });
  const worker = rig.fake.factory.drivers.at(-1)!.ctx.worker!;
  lent!.add(docs);
  await until(() => worker.folders?.().length === 1);
  expect((await info()).folders).toEqual([realRoot(docs)]);
  // No other device widens it, the owner's own included.
  await expect(ask(owner, { type: "configure_agent", session: session.id, addFolder: docs })).rejects.toThrow(
    "the folders of nook are lent there: /add-dir at that computer adds one",
  );
  lent!.remove(docs);
  await until(() => worker.folders?.().length === 0);
});
