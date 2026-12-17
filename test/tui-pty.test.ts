import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { LEAVE, POP_KEYS, PUSH_KEYS } from "../src/tui/term.ts";
import { type FakeCore, startFake, tempDir } from "./support/harness.ts";
import { screen } from "./support/tui-screen.ts";

setDefaultTimeout(20_000);

const MAIN = join(import.meta.dir, "..", "src", "main.ts");
let dir: ReturnType<typeof tempDir>;
let fake: FakeCore;

afterEach(async () => {
  await fake.core.stop();
  dir[Symbol.dispose]();
});

/** Runs `wisp ui` on a pseudo-terminal we control, as a terminal would see it. */
async function pty() {
  dir = tempDir();
  fake = await startFake(dir.path);
  let out = "";
  const decoder = new TextDecoder();
  const proc = Bun.spawn([process.execPath, MAIN, "ui", "--socket", fake.socket, "--data", fake.data], {
    cwd: dir.path,
    env: { ...process.env, XDG_CONFIG_HOME: join(dir.path, "config"), TERM: "xterm-kitty" },
    terminal: {
      cols: 100,
      rows: 30,
      data: (_, d) => {
        out += decoder.decode(d, { stream: true });
      },
    },
  });
  const until = async (needle: string, from = 0) => {
    for (const end = Date.now() + 15_000; Date.now() < end; await Bun.sleep(10))
      if (out.indexOf(needle, from) !== -1) return out.indexOf(needle, from);
    throw new Error(`no ${JSON.stringify(needle)} in ${JSON.stringify(out.slice(-400))}`);
  };
  /** Waits until the screen, as a terminal of this size would show it, passes `check`. */
  const shows = async (check: (rows: string[]) => boolean, width: number, height: number) => {
    for (const end = Date.now() + 15_000; Date.now() < end; await Bun.sleep(10))
      if (check(screen(out, width, height))) return;
    throw new Error(`the screen never matched:\n${screen(out, width, height).join("\n")}`);
  };
  return { proc, until, shows, out: () => out, send: (s: string) => proc.terminal!.write(s) };
}

const count = (s: string, needle: string) => s.split(needle).length - 1;

test("on a kitty-like terminal: queries answered, keys pushed, a turn shown, Ctrl+C twice restores everything", async () => {
  const t = await pty();
  await t.until("\x1b[c");
  expect(t.out()).toStartWith("\x1b[?1049h\x1b[?25l\x1b[?7l\x1b[?2004h\x1b[?1000h\x1b[?1006h\x1b[?u");
  t.send("\x1b[?0u\x1b_Gi=31;OK\x1b\\\x1b_Gi=32,e=T,U=1;OK\x1b\\\x1b[6;18;9t\x1b[?62;22c");
  await t.until(PUSH_KEYS);
  await t.until("No session open.");
  t.send("hello\r");
  await t.until("$0.0010");
  const before = t.out().length;
  t.proc.terminal!.resize(50, 12);
  await t.until("\x1b[2J", before);
  t.proc.terminal!.resize(20, 4);
  await t.until("wisp needs 24×6", before);
  t.proc.terminal!.resize(100, 30);
  t.send("\x1b[99;5u");
  await t.until("again to quit");
  t.send("\x1b[99;5u");
  expect(await t.proc.exited).toBe(0);
  const out = t.out();
  // The launch screen's logo is deleted on leaving too.
  expect(out.replace(/\x1b_Ga=d,d=I,q=2,i=\d+\x1b\\/g, "")).toEndWith(POP_KEYS + LEAVE);
  expect(count(out, PUSH_KEYS)).toBe(1);
  expect(count(out, POP_KEYS)).toBe(1);
  expect(count(out, "\x1b[?1049h")).toBe(1);
  expect(count(out, "\x1b[?1049l")).toBe(1);
  expect(count(out, "\x1b[?2026h")).toBe(count(out, "\x1b[?2026l"));
  expect(out).not.toContain("48;2;26;17;12");
});

test("on a terminal that answers nothing: legacy keys work and the keyboard stack is left alone", async () => {
  const t = await pty();
  await t.until("No session open.");
  t.send("\x03");
  t.send("\x03");
  expect(await t.proc.exited).toBe(0);
  expect(t.out()).not.toContain(PUSH_KEYS);
  expect(t.out()).not.toContain(POP_KEYS);
  expect(t.out()).toEndWith(LEAVE);
});

test("SIGTERM restores the terminal too", async () => {
  const t = await pty();
  t.send("\x1b[?1u\x1b[?62c");
  await t.until(PUSH_KEYS);
  await t.until("No session open.");
  t.send("half typed");
  await t.until("half typed");
  t.proc.kill("SIGTERM");
  expect(await t.proc.exited).toBe(143);
  expect(t.out()).toEndWith(POP_KEYS + LEAVE);
});

test("an image through the running app: sent once by path, drawn as placeholders, deleted on leaving", async () => {
  const t = await pty();
  t.send("\x1b[?0u\x1b_Gi=31;OK\x1b\\\x1b_Gi=32,e=T,U=1;OK\x1b\\\x1b[6;2;1t\x1b[?62;22c");
  await t.until(PUSH_KEYS);
  await t.until("No session open.");
  t.send("image\r");
  await t.until("\x1b_Ga=T,U=1,q=2,f=100,");
  await t.until("\u{10eeee}");
  t.proc.terminal!.resize(90, 24);
  t.send("count 30\r");
  await t.shows((rows) => rows.some((r) => /│ 29$/.test(r)) && !rows.some((r) => r.includes("working")), 90, 24);
  const back = t.out().length;
  t.send("\x1b[1;5H");
  await t.until("\u{10eeee}", back);
  t.send("\x03\x03");
  expect(await t.proc.exited).toBe(0);
  const out = t.out();
  // The picture once by path. The launch screen's logo, if it was drawn in time, goes by its bytes.
  expect(count(out, ",t=f;")).toBe(1);
  const id = /\x1b_Ga=T,U=1,q=2,f=100,i=(\d+),p=1,c=2,r=1,t=f;([A-Za-z0-9+/=]+)\x1b\\/.exec(out)!;
  expect(atob(id[2]!)).toEndWith(".png");
  expect(out).toContain(`\x1b_Ga=d,d=I,q=2,i=${id[1]}\x1b\\`);
  expect(out).toEndWith(LEAVE);
});

test("an image on a terminal without graphics is one line", async () => {
  const t = await pty();
  await t.until("No session open.");
  t.send("image\r");
  await t.until("image 2×2");
  t.send("\x03\x03");
  expect(await t.proc.exited).toBe(0);
  expect(t.out()).not.toContain("\x1b_Ga=T");
  expect(t.out()).not.toContain("\u{10eeee}");
});

test("an error after the UI took the terminal is printed after the terminal is restored", async () => {
  dir = tempDir();
  fake = await startFake(dir.path);
  let out = "";
  const script = `import { enterTerminal } from ${JSON.stringify(join(import.meta.dir, "..", "src", "tui", "term.ts"))};
enterTerminal(); setTimeout(() => { throw new Error("boom in a render"); }, 50); setInterval(() => {}, 1000);`;
  const proc = Bun.spawn([process.execPath, "-e", script], {
    terminal: {
      cols: 80,
      rows: 24,
      data: (_, d) => {
        out += new TextDecoder().decode(d);
      },
    },
  });
  expect(await proc.exited).toBe(1);
  await Bun.sleep(20);
  const restored = out.indexOf(LEAVE);
  expect(restored).toBeGreaterThan(-1);
  expect(out.indexOf("boom in a render")).toBeGreaterThan(restored);
});
