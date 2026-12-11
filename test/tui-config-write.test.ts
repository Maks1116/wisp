import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { profileLabel } from "../src/tui/accounts.ts";
import { setKey, writeSetting } from "../src/tui/config-write.ts";
import { tempDir } from "./support/harness.ts";

const OWNED = `# my wisp
[layout]
# where the list goes
sidebar = "left"   # keep it left
wheelLines = 5

# colours
[theme.colors]
accent = "#ff0000"
`;

test("an existing key changes in place and keeps its comment", () => {
  expect(setKey(OWNED, "layout", "sidebar", "right")).toBe(OWNED.replace(`sidebar = "left"`, `sidebar = "right"`));
});

test("a missing key goes after the table's last key, before the blank line and the next table's comment", () => {
  expect(setKey(OWNED, "layout", "showEmail", true)).toBe(OWNED.replace("wheelLines = 5\n", "wheelLines = 5\nshowEmail = true\n"));
});

test("a missing table goes at the end", () => {
  const text = "# only colours\n[theme.colors]\naccent = \"#ff0000\"\n";
  expect(setKey(text, "layout", "sidebarShown", false)).toBe(`${text}\n[layout]\nsidebarShown = false\n`);
  expect(setKey("", "layout", "sidebarShown", false)).toBe("[layout]\nsidebarShown = false\n");
});

test("a shape it cannot change safely is left alone", () => {
  expect(setKey("layout = { sidebar = \"left\" }\n", "layout", "sidebar", "right")).toBeUndefined();
  expect(setKey("layout.sidebar = \"left\"\n", "layout", "sidebar", "right")).toBeUndefined();
  expect(setKey("[layout]\nsidebar = [\n  \"left\",\n]\n", "layout", "sidebar", "right")).toBeUndefined();
  expect(setKey("[layout\nbroken", "layout", "sidebar", "right")).toBeUndefined();
});

test("the file is written, created when missing, and a refusal names the line to add", () => {
  using dir = tempDir();
  const path = join(dir.path, "wisp", "config.toml");
  expect(writeSetting(path, "layout", "showEmail", true)).toEqual({ ok: true });
  expect(readFileSync(path, "utf8")).toBe("[layout]\nshowEmail = true\n");
  writeFileSync(path, "layout = {}\n");
  expect(writeSetting(path, "layout", "showEmail", false)).toEqual({ ok: false, line: "[layout] showEmail = false" });
});

test("a profile's label: its own, else a first name from the organization, else its position, never the email", () => {
  const profiles = [
    { id: "default", available: true, account: { email: "ann@example.com", organization: "Ann's Organization", plan: "max" } },
    { id: "work", available: true, account: { email: "ann@corp.example", organization: "Corp Example" } },
    { id: "own", available: true, label: "home", account: { organization: "Bob's Organization" } },
    { id: "mail", available: true, account: { email: "zed@example.com", organization: "zed@example.com's Organization" } },
  ];
  expect(profiles.map((p) => profileLabel(profiles, p.id))).toEqual(["Ann", "acc 2", "home", "acc 4"]);
});
