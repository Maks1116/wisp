import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { tinyPng } from "./support/fake.ts";
import { type FakeCore, isEvent, startFake, tempDir } from "./support/harness.ts";

const MAIN = join(import.meta.dir, "..", "src", "main.ts");
let dir: ReturnType<typeof tempDir>;
let fake: FakeCore;

afterEach(async () => {
  await fake.core.stop();
  dir[Symbol.dispose]();
});

async function say(text: string, input = "") {
  const proc = Bun.spawn(
    [process.execPath, MAIN, "say", "--socket", fake.socket, "--data", fake.data, "--cwd", dir.path, text],
    {
      stdin: new Blob([input]),
      stdout: "pipe",
      env: { ...process.env },
    },
  );
  return { code: await proc.exited, out: await new Response(proc.stdout).text() };
}

test("wisp say streams the reply and prints usage", async () => {
  dir = tempDir();
  fake = await startFake(dir.path);
  const { code, out } = await say("hello");
  expect(out).toBe("Hello\n[completed] in 0.0s   in 3 out 5 cache read 100 write 0   $0.0010\n");
  expect(code).toBe(0);
  const c = await fake.client();
  expect((await c.request({ type: "list_sessions" })).sessions.map((s) => s.title)).toEqual(["hello"]);
});

test("wisp say asks on the terminal and sends the answer", async () => {
  dir = tempDir();
  fake = await startFake(dir.path);
  const { code, out } = await say("write", "y\n");
  expect(out).toContain("- Write hello.txt\n? Write hello.txt [y]es / [a]lways / [n]o: ");
  expect(out).toContain("  ok: wrote hello.txt\nDone.\n[completed]");
  expect(code).toBe(0);
});

test("wisp say reads one line per question, asks again on anything else, and takes the first letter", async () => {
  dir = tempDir();
  fake = await startFake(dir.path);
  const { code, out } = await say("write", "maybe\n\nYES please\nn\nn\n");
  expect(out.split("? Write hello.txt").length - 1).toBe(3);
  expect(out).toContain("  ok: wrote hello.txt\n");
  expect(code).toBe(0);
});

test("wisp say cancels the question when input ends", async () => {
  dir = tempDir();
  fake = await startFake(dir.path);
  const { code, out } = await say("write", "what\n");
  expect(out).toContain("[cancelled]");
  expect(code).toBe(1);
});

test("wisp say --image sends each picture by path with the prompt, and refuses a file that is not one", async () => {
  dir = tempDir();
  fake = await startFake(dir.path);
  const png = join(dir.path, "shot.png");
  await Bun.write(png, tinyPng());
  await Bun.write(join(dir.path, "notes.png"), "text");
  const run = (...args: string[]) =>
    Bun.spawn(
      [process.execPath, MAIN, "say", "--socket", fake.socket, "--data", fake.data, "--cwd", dir.path, ...args],
      { stdout: "pipe", stderr: "pipe" },
    );
  const ok = run("--image", png, "--image", png, "hello");
  expect(await ok.exited).toBe(0);
  const c = await fake.client();
  const [s] = (await c.request({ type: "list_sessions" })).sessions;
  await c.request({ type: "attach", session: s!.id, from: 0 });
  const prompt = (await c.waitFor(isEvent("prompt"))) as { event: { images?: { mime: string; width?: number }[] } };
  expect(prompt.event.images!.map((i) => [i.mime, i.width])).toEqual([
    ["image/png", 2],
    ["image/png", 2],
  ]);
  const bad = run("--image", join(dir.path, "notes.png"), "hi");
  expect(await bad.exited).toBe(1);
  expect(await new Response(bad.stderr).text()).toBe(
    `wisp: ${join(dir.path, "notes.png")} is not a PNG, JPEG, GIF or WebP picture\n`,
  );
});
