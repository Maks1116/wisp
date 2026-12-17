import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fromHex } from "../src/wire/bytes.ts";
import { McpConsent, McpHub } from "../src/worker/mcp.ts";
import { mcpCli } from "../src/worker/mcp-cli.ts";
import { readServers } from "../src/worker/mcp-config.ts";
import { addServer, parseServer, removeServer, words } from "../src/worker/mcp-edit.ts";
import { ask, Rig } from "./support/computers.ts";
import { tempDir } from "./support/harness.ts";
import { device } from "./support/remote.ts";

const SERVER = join(import.meta.dir, "fixtures", "mcp-server.ts");

const BEFORE = `# my wisp
[core]
tray = false # no tray here

[mcp.old]
command = "old-server"

[mcp.old.env]
A = "1"

[layout]
sidebarWidth = 30
`;

test("a command, a URL or one server's pasted JSON, with env or header lines", () => {
  expect(words(`npx -y "@scope/server x" it\\'s`)).toEqual(["npx", "-y", "@scope/server x", "it's"]);
  expect(parseServer("gh", "npx -y @mcp/github", ["TOKEN=abc=d"])).toEqual({
    command: "npx",
    args: ["-y", "@mcp/github"],
    env: { TOKEN: "abc=d" },
  });
  expect(parseServer("web", "https://x.io/mcp", ["Authorization: Bearer k"])).toEqual({
    type: "http",
    url: "https://x.io/mcp",
    headers: { Authorization: "Bearer k" },
  });
  expect(parseServer("j", `{"command": "uvx", "args": ["srv"], "env": {"K": "v"}}`)).toEqual({
    command: "uvx",
    args: ["srv"],
    env: { K: "v" },
  });
  expect(parseServer("s", `{"type": "sse", "url": "https://x.io/sse"}`)).toMatchObject({ type: "sse" });
  expect(parseServer("x", "npx a", ["no equals"])).toBe("no equals: a variable is KEY=value");
  expect(parseServer("x", "{nope")).toBe("that JSON does not parse");
  expect(parseServer("x", `{"args": []}`)).toBe("the JSON needs a command or a url");
  expect(parseServer("bad name", "npx")).toStartWith("bad name: a server name is");
});

test("adding and removing keeps the rest of the file, comments included", () => {
  using dir = tempDir();
  const path = join(dir.path, "config.toml");
  writeFileSync(path, BEFORE);
  const gh = parseServer("gh", "npx -y @mcp/github", ["TOKEN=secret"]);
  expect(addServer(path, "gh", gh as never)).toBeUndefined();
  expect(addServer(path, "old", gh as never)).toBe("old is named already");
  const text = readFileSync(path, "utf8");
  expect(text).toStartWith(BEFORE.slice(0, BEFORE.indexOf("[layout]")));
  expect(text).toContain('[mcp.gh]\ncommand = "npx"\nargs = ["-y", "@mcp/github"]\n\n[mcp.gh.env]\nTOKEN = "secret"');
  expect(text).toEndWith("[layout]\nsidebarWidth = 30\n");
  const { specs } = readServers([], path, {});
  expect(specs.map((s) => s.name)).toEqual(["old", "gh"]);
  expect(removeServer(path, "gh")).toBeUndefined();
  expect(readFileSync(path, "utf8")).toBe(BEFORE);
  expect(removeServer(path, "gh")).toBe(`gh is not in ${path}`);
});

test("wisp mcp lists, adds and removes, and never prints a value of env or headers", () => {
  using dir = tempDir();
  const said: string[] = [];
  const io = { out: (l: string) => said.push(l), folder: dir.path };
  expect(mcpCli(["list"], io)).toBe(0);
  expect(said.pop()).toBe(`none in ${join(dir.path, "config.toml")}`);
  expect(mcpCli(["add", "gh", "--env", "TOKEN=hush", "--", "npx", "-y", "@mcp/github x"], io)).toBe(0);
  expect(mcpCli(["add", "web", "--header", "Authorization: Bearer hush", "https://x.io/mcp"], io)).toBe(0);
  expect(mcpCli(["add", "gh", "--", "other"], io)).toBe(1);
  expect(said.pop()).toBe("wisp mcp: gh is named already");
  said.length = 0;
  mcpCli(["list"], io);
  expect(said).toEqual(["gh   npx -y @mcp/github x   env TOKEN", "web   https://x.io/mcp   headers Authorization"]);
  expect(said.join("\n")).not.toContain("hush");
  expect(mcpCli(["remove", "gh"], io)).toBe(0);
  expect(mcpCli(["add", "gh"], io)).toBe(2);
});

test("a server added while wisp lends a folder starts at the next list, with no restart", async () => {
  const rig = new Rig();
  try {
    const owner = await rig.start();
    const conf = join(rig.dir.path, "nook-wisp");
    const nook = await rig.computer(owner, "nook", "own", {}, undefined, (lent) => {
      return new McpHub({
        lent,
        config: join(conf, "config.toml"),
        consent: new McpConsent(join(conf, "mcp-on.json")),
      });
    });
    const coreKey = fromHex((await ask(owner, { type: "core_info" })).remote.key)!;
    const guest = await device({ url: nook.url, coreKey }, nook.keys);
    rig.ends.push(() => guest.close());
    expect((await ask(guest, { type: "worker_mcp", action: "list" })).servers).toEqual([]);
    const said: string[] = [];
    const io = { out: (l: string) => said.push(l), folder: conf };
    expect(mcpCli(["add", "fix", "--", process.execPath, SERVER], io)).toBe(0);
    let servers: { name: string; state: string }[] = [];
    const end = Date.now() + 8000;
    while (!servers.some((s) => s.name === "fix" && s.state === "on") && Date.now() < end) {
      servers = (await ask(guest, { type: "worker_mcp", action: "list" })).servers;
      await Bun.sleep(50);
    }
    expect(servers).toEqual([expect.objectContaining({ name: "fix", state: "on", tools: 5 })]);
  } finally {
    await rig.stop();
  }
});
