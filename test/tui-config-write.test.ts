import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyEdit, type Value, writeEdits } from "../src/config-edit.ts";
import { profileLabel } from "../src/tui/accounts.ts";

const setKey = (text: string, table: string, key: string, value: Value) => applyEdit(text, { table, key, value });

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
  expect(setKey(OWNED, "layout", "showEmail", true)).toBe(
    OWNED.replace("wheelLines = 5\n", "wheelLines = 5\nshowEmail = true\n"),
  );
});

test("a missing table goes at the end", () => {
  const text = '# only colours\n[theme.colors]\naccent = "#ff0000"\n';
  expect(setKey(text, "layout", "sidebarShown", false)).toBe(`${text}\n[layout]\nsidebarShown = false\n`);
  expect(setKey("", "layout", "sidebarShown", false)).toBe("[layout]\nsidebarShown = false\n");
});

test("a shape it cannot change safely is left alone", () => {
  expect(setKey('layout = { sidebar = "left" }\n', "layout", "sidebar", "right")).toBeUndefined();
  expect(setKey('layout.sidebar = "left"\n', "layout", "sidebar", "right")).toBeUndefined();
  expect(setKey('[layout]\nsidebar = [\n  "left",\n]\n', "layout", "sidebar", "right")).toBeUndefined();
  expect(setKey("[layout\nbroken", "layout", "sidebar", "right")).toBeUndefined();
});

test("the file is written, created when missing, and a refusal names the line to add", () => {
  using dir = tempDir();
  const path = join(dir.path, "wisp", "config.toml");
  expect(writeEdits(path, [{ table: "layout", key: "showEmail", value: true }])).toEqual({ ok: true });
  expect(readFileSync(path, "utf8")).toBe("[layout]\nshowEmail = true\n");
  writeFileSync(path, "layout = {}\n");
  expect(writeEdits(path, [{ table: "layout", key: "showEmail", value: false }])).toEqual({
    ok: false,
    byHand: ["[layout] showEmail = false"],
  });
});

const PROFILES = `[agent]
model = "opus" # mine
switchOrder = ["default", "work"]

# accounts
[profiles.work]
dir = "~/.claude-work"
label = "office"

[profiles.home]
dir = "~/.claude-home"

[layout]
sidebar = "left"
`;

test("strings, numbers and lists change in place, and a key can be taken out", () => {
  expect(setKey(PROFILES, "agent", "model", "sonnet")).toBe(PROFILES.replace(`"opus" # mine`, `"sonnet" # mine`));
  expect(setKey(PROFILES, "agent", "switchOrder", ["work", "default"])).toBe(
    PROFILES.replace(`["default", "work"]`, `["work", "default"]`),
  );
  expect(setKey(PROFILES, "layout", "panelMaxRows", 12)).toBe(
    PROFILES.replace(`sidebar = "left"\n`, `sidebar = "left"\npanelMaxRows = 12\n`),
  );
  expect(applyEdit(PROFILES, { table: "agent", key: "model", unset: true })).toBe(
    PROFILES.replace(`model = "opus" # mine\n`, ""),
  );
  expect(applyEdit(PROFILES, { table: "agent", key: "effort", unset: true })).toBe(PROFILES);
});

test("a new profile goes after the other profiles, and removing one takes only its table", () => {
  expect(setKey(PROFILES, "profiles.spare", "dir", "~/.claude-spare")).toBe(
    PROFILES.replace(
      `dir = "~/.claude-home"\n`,
      `dir = "~/.claude-home"\n\n[profiles.spare]\ndir = "~/.claude-spare"\n`,
    ),
  );
  expect(applyEdit(PROFILES, { table: "profiles.home", drop: true })).toBe(
    PROFILES.replace(`\n[profiles.home]\ndir = "~/.claude-home"\n`, ""),
  );
  expect(applyEdit(PROFILES, { table: "profiles.work", drop: true })).toBe(
    PROFILES.replace(`[profiles.work]\ndir = "~/.claude-work"\nlabel = "office"\n\n`, ""),
  );
  expect(
    applyEdit('[profiles.work]\ndir = "x"\n[profiles.work.extra]\na = 1\n', { table: "profiles.work", drop: true }),
  ).toBeUndefined();
  expect(
    applyEdit('[agent]\nswitchOrder = [\n  "a",\n]\n', { table: "agent", key: "switchOrder", value: ["b"] }),
  ).toBeUndefined();
});

test("a profile's label: its own, else a first name from the organization, else its position, never the email", () => {
  const profiles = [
    {
      id: "default",
      available: true,
      account: { email: "ann@example.com", organization: "Ann's Organization", plan: "max" },
    },
    { id: "work", available: true, account: { email: "ann@corp.example", organization: "Corp Example" } },
    { id: "own", available: true, label: "home", account: { organization: "Bob's Organization" } },
    {
      id: "mail",
      available: true,
      account: { email: "zed@example.com", organization: "zed@example.com's Organization" },
    },
  ];
  expect(profiles.map((p) => profileLabel(profiles, p.id))).toEqual(["Ann", "acc 2", "home", "acc 4"]);
});
