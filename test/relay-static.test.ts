import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { relayKey } from "../src/relay/key.ts";
import { relayDeviceUrl, relayUrlProblem } from "../src/wire/relay.ts";
import { relay } from "./support/relay.ts";

let r: ReturnType<typeof relay> | undefined;
afterEach(() => {
  r?.stop();
  r = undefined;
});

/** A folder to serve, with a secret beside it that no request may reach. */
function site() {
  const top = mkdtempSync(join(tmpdir(), "wisp-static-"));
  const files = join(top, "site");
  mkdirSync(join(files, "app"), { recursive: true });
  writeFileSync(join(files, "index.html"), "<!doctype html><p>wisp</p>");
  writeFileSync(join(files, "app", "main.js"), "console.log(1)");
  writeFileSync(join(files, "style.css"), "p{}");
  mkdirSync(join(files, "empty"));
  writeFileSync(join(top, "secret.txt"), "SECRET");
  symlinkSync(join(top, "secret.txt"), join(files, "link.txt"));
  return files;
}

/** A request written by hand, so no client tidies the path first. Gives the status line and the body. */
async function raw(port: number, path: string, method = "GET") {
  let text = "";
  await new Promise<void>((done) => {
    void Bun.connect({
      hostname: "127.0.0.1",
      port,
      socket: {
        open: (s) => void s.write(`${method} ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`),
        data: (_, chunk) => {
          text += chunk.toString();
        },
        close: () => done(),
        error: () => done(),
      },
    });
  });
  return { status: text.split("\r\n")[0]!, body: text.slice(text.indexOf("\r\n\r\n") + 4) };
}

test("files are served with their types and strict headers, a folder gives its index and never a listing", async () => {
  r = relay({ files: site() });
  const index = await fetch(`${r.url.replace("ws", "http")}/`);
  expect(index.status).toBe(200);
  expect(index.headers.get("content-type")).toStartWith("text/html");
  expect(await index.text()).toContain("wisp");
  const csp = index.headers.get("content-security-policy")!;
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).not.toContain("unsafe");
  expect(index.headers.get("referrer-policy")).toBe("no-referrer");
  expect(index.headers.get("x-frame-options")).toBe("DENY");
  expect(index.headers.get("x-content-type-options")).toBe("nosniff");
  const js = await fetch(`${r.url.replace("ws", "http")}/app/main.js`);
  expect(js.headers.get("content-type")).toStartWith("text/javascript");
  expect((await fetch(`${r.url.replace("ws", "http")}/style.css`)).headers.get("content-type")).toStartWith("text/css");
  expect((await fetch(`${r.url.replace("ws", "http")}/app/`)).status).toBe(404);
  expect((await fetch(`${r.url.replace("ws", "http")}/empty`)).status).toBe(404);
  expect((await fetch(`${r.url.replace("ws", "http")}/`, { method: "POST" })).status).toBe(405);
  const health = await fetch(`${r.url.replace("ws", "http")}/health`);
  expect(await health.text()).toBe("ok\n");
  expect(health.headers.get("x-content-type-options")).toBe("nosniff");
  expect((await fetch(`${r.url.replace("ws", "http")}/core`)).status).toBe(426);
});

test("no path reaches outside the folder, by dots, encodings, backslashes or links", async () => {
  r = relay({ files: site() });
  for (const path of [
    "/../secret.txt",
    "/app/../../secret.txt",
    "/%2e%2e/secret.txt",
    "/%2E%2E%2Fsecret.txt",
    "/..%5csecret.txt",
    "/app/..%2f..%2fsecret.txt",
    "/link.txt",
    "/index.html%00.js",
    "/%ff",
  ]) {
    const answer = await raw(r.port, path);
    expect(answer.body).not.toContain("SECRET");
    expect(answer.status).not.toContain("200");
  }
  expect((await raw(r.port, "/app/main.js")).status).toContain("200");
});

test("without a folder only the health check and the WebSocket paths answer", async () => {
  r = relay();
  expect((await fetch(`${r.url.replace("ws", "http")}/`)).status).toBe(404);
  expect((await fetch(`${r.url.replace("ws", "http")}/health`)).status).toBe(200);
});

test("the relay's key is made once, kept private, and a key file others can read is refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "wisp-relay-key-"));
  const first = relayKey(dir);
  expect(relayKey(dir).publicKey).toEqual(first.publicKey);
  const file = join(dir, "relay-key.json");
  chmodSync(file, 0o644);
  expect(() => relayKey(dir)).toThrow();
  chmodSync(file, 0o600);
  writeFileSync(file, "{}", { mode: 0o600 });
  expect(() => relayKey(dir)).toThrow();
  expect(readFileSync(file, "utf8")).toBe("{}");
});

test("relay addresses: a ws or wss host only, and the device URL names the core's key", () => {
  expect(relayUrlProblem("wss://wisp.example.org")).toBeUndefined();
  expect(relayUrlProblem("ws://127.0.0.1:7811")).toBeUndefined();
  for (const bad of [
    "https://wisp.example.org",
    "wss://wisp.example.org/path",
    "wss://user@wisp.example.org",
    "nonsense",
  ])
    expect(relayUrlProblem(bad)).toBeString();
  expect(relayDeviceUrl("wss://wisp.example.org", new Uint8Array(32).fill(0xab))).toBe(
    `wss://wisp.example.org/c/${"ab".repeat(32)}`,
  );
});

test("wisp relay runs in the foreground, answers its health check, and stops on SIGTERM", async () => {
  const data = mkdtempSync(join(tmpdir(), "wisp-relay-cli-"));
  const bad = Bun.spawnSync(["bun", "src/main.ts", "relay", "--limit", "nonsense=1"], { stderr: "pipe" });
  expect(bad.exitCode).toBe(2);
  const help = Bun.spawnSync(["bun", "src/main.ts", "relay", "--help"], { stdout: "pipe" });
  expect(help.exitCode).toBe(0);
  expect(help.stdout.toString()).toContain("pickupMs=10000");
  const child = Bun.spawn(
    ["bun", "src/main.ts", "relay", "--listen", "127.0.0.1:0", "--data", data, "--limit", "pickupMs=5000"],
    { stderr: "pipe" },
  );
  let log = "";
  const reader = child.stderr.getReader();
  while (!/listening on 127\.0\.0\.1:(\d+)/.test(log)) {
    const { value, done } = await reader.read();
    if (done) break;
    log += new TextDecoder().decode(value);
  }
  const port = /listening on 127\.0\.0\.1:(\d+)/.exec(log)![1];
  expect(await (await fetch(`http://127.0.0.1:${port}/health`)).text()).toBe("ok\n");
  child.kill("SIGTERM");
  expect(await child.exited).toBe(0);
});
