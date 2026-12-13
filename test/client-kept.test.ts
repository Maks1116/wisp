import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { coresCommand } from "../src/client/cli.ts";
import { knownCores } from "../src/client/cores.ts";
import { cardOf, keptFrom } from "../src/client/kept.ts";

const KEY = "ab".repeat(32);

test("one bad entry in cores.json is skipped with a line saying so, and the rest are read and printed safely", async () => {
  const folder = mkdtempSync(join(tmpdir(), "wisp-kept-"));
  const good = { name: "home\u001b[31m", key: KEY, addresses: ["ws://10.0.0.2:7777/"], added: 0 };
  const fine = { name: "lab", key: "cd".repeat(32), addresses: ["ws://10.0.0.3:7777/"], added: 0 };
  writeFileSync(
    join(folder, "cores.json"),
    JSON.stringify({
      cores: [
        { name: "bad", key: "zz", addresses: [] },
        fine,
        { name: "far", key: "ef".repeat(32), addresses: ["file:///etc/passwd"] },
        good,
      ],
    }),
  );
  expect(knownCores(folder).map((c) => c.name)).toEqual(["lab"]);
  const out: string[] = [];
  const err: string[] = [];
  expect(await coresCommand([], { out: (l) => out.push(l), err: (l) => err.push(l), folder })).toBe(0);
  expect(err).toEqual([
    "wisp: a stored core was skipped: bad: its key is not 64 hex characters",
    "wisp: a stored core was skipped: far: its addresses are not ws:// or wss:// addresses",
    "wisp: a stored core was skipped: home?[31m: its name is not printable text",
  ]);
  expect(out).toEqual([`lab   ws://10.0.0.3:7777/   key ${"cd".repeat(8)}   paired 1970-01-01`]);
});

test("a paired core's card keeps its relay apart from its direct addresses, so the relay is never cut off", () => {
  const direct = ["ws://a:1/", "ws://b:1/", "ws://c:1/", "ws://d:1/", "ws://e:1/"];
  const kept = keptFrom({ name: "home", key: KEY, addresses: direct.slice(0, 4), relay: "wss://relay.example" });
  expect(kept.addresses.at(-1)).toBe(`wss://relay.example/c/${KEY}`);
  expect(cardOf({ ...kept, addresses: [...direct, kept.addresses.at(-1)!] })).toEqual({
    name: "home",
    key: KEY,
    addresses: direct.slice(0, 4),
    relay: "wss://relay.example",
  });
});
