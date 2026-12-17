import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import type { SessionFiles } from "../src/core/driver.ts";
import type { CoreMessage } from "../src/protocol.ts";
import { Lent } from "../src/worker/lent.ts";
import type { FileRequest } from "../src/worker/transfer.ts";
import { bytes, Rig } from "./support/computers.ts";

let rig: Rig;
const machine = hostname();

afterEach(() => rig.stop());

async function fetch(files: SessionFiles, input: { from: string; path: string }) {
  const p = await files.prepareFetch!(input);
  if ("refused" in p) return { refused: p.refused };
  return { title: p.title, ...(await p.run("call-1")) };
}

test("the owner's session fetches from a guest's computer only what the person there allows, inside what it lends", async () => {
  rig = new Rig();
  const owner = await rig.start();
  const asked: FileRequest[] = [];
  let yes = true;
  const extra = join(rig.dir.path, "extra");
  mkdirSync(extra);
  writeFileSync(join(extra, "notes.txt"), "lent too");
  const nook = await rig.computer(
    owner,
    "nook",
    "own",
    {
      ask: async (r) => {
        asked.push(r);
        return yes;
      },
    },
    (root) => {
      const lent = new Lent(root);
      lent.add(extra);
      return lent;
    },
  );
  writeFileSync(join(nook.root, "build.bin"), bytes(1_500_000));
  writeFileSync(join(rig.dir.path, "secret.txt"), "not lent");
  mkdirSync(join(rig.dir.path, "proj"));
  const here = await rig.filesOf(owner, join(rig.dir.path, "proj"));

  expect(await fetch(here, { from: "nook", path: "build.bin" })).toMatchObject({
    title: "fetch build.bin from nook",
    ok: true,
    text: expect.stringContaining("Fetched build.bin (1.5 MB) from nook."),
  });
  expect(asked).toEqual([expect.objectContaining({ from: machine, path: "build.bin" })]);
  expect(readFileSync(join(rig.dir.path, "inbox", "nook", "build.bin"))).toEqual(Buffer.from(bytes(1_500_000)));
  expect(await fetch(here, { from: "nook", path: join(extra, "notes.txt") })).toMatchObject({ ok: true });
  expect(readFileSync(join(rig.dir.path, "inbox", "nook", "notes.txt"), "utf8")).toBe("lent too");

  // Outside what nook lends: refused there before anyone is asked.
  asked.length = 0;
  expect(await fetch(here, { from: "nook", path: "../secret.txt" })).toMatchObject({
    ok: false,
    text: "nook refused ../secret.txt.",
  });
  expect(asked).toEqual([]);
  yes = false;
  expect(await fetch(here, { from: "nook", path: "build.bin" })).toMatchObject({
    ok: false,
    text: "nook refused build.bin.",
  });
});

test("nobody at the holding computer means no, and the size limit holds after a yes", async () => {
  rig = new Rig();
  const owner = await rig.start({ files: { maxBytes: 1000 } });
  // A computer with nobody at it: no one to ask.
  const box = await rig.computer(owner, "box", "all");
  writeFileSync(join(box.root, "a.txt"), "x");
  const asked: FileRequest[] = [];
  const nook = await rig.computer(owner, "nook", "own", {
    ask: async (r) => {
      asked.push(r);
      return true;
    },
  });
  writeFileSync(join(nook.root, "big.bin"), bytes(2000));
  mkdirSync(join(rig.dir.path, "proj"));
  const here = await rig.filesOf(owner, join(rig.dir.path, "proj"));
  expect(await fetch(here, { from: "box", path: "a.txt" })).toMatchObject({ ok: false, text: "box refused a.txt." });
  expect(await fetch(here, { from: "nook", path: "big.bin" })).toMatchObject({
    ok: false,
    text: "big.bin is 2.0 kB, more than the 1.0 kB this core passes on.",
  });
  expect(asked).toHaveLength(1);
  expect((await fetch(here, { from: "proj", path: "x" })).refused).toContain("No computer named proj");
});

test("a guest's session fetches only from the owner, and only while the owner is there to allow it", async () => {
  rig = new Rig();
  const owner = await rig.start();
  const nook = await rig.computer(owner, "nook", "own", { ask: async () => true });
  const box = await rig.computer(owner, "box", "all");
  writeFileSync(join(box.root, "b.txt"), "box's");
  const shared = join(rig.dir.path, "owner-files");
  mkdirSync(shared);
  writeFileSync(join(shared, "spec.md"), "the spec");
  const guest = await rig.filesOf(owner, nook.root, "nook");

  expect((await fetch(guest, { from: "box", path: "b.txt" })).refused).toContain("No computer named box");
  expect(await fetch(guest, { from: machine, path: join(shared, "spec.md") })).toMatchObject({
    ok: false,
    text: `Nobody is at ${machine} to allow it, so nothing is fetched.`,
  });
  expect((await fetch(guest, { from: machine, path: "spec.md" })).refused).toBe(
    `Give the whole path on ${machine}, from / or ~.`,
  );
  const seen: CoreMessage[] = [];
  await rig.watching(owner, true, seen);
  expect(await fetch(guest, { from: machine, path: join(shared, "spec.md") })).toMatchObject({ ok: true });
  expect(seen).toEqual([
    expect.objectContaining({ type: "file_request", from: "nook", path: join(shared, "spec.md") }),
  ]);
  // It landed on the guest's own computer, which asked for it: nothing more was asked there.
  expect(readFileSync(join(nook.root, "wisp-inbox", machine, "spec.md"), "utf8")).toBe("the spec");
});
