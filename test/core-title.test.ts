import { afterEach, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Transcript } from "../src/client/transcript.ts";
import { Session, type SessionHooks } from "../src/core/session.ts";
import { fakeFactory } from "./support/fake.ts";
import { type FakeCore, isEvent, startFake, tempDir, type Watched } from "./support/harness.ts";

const USER = { kind: "user", name: "ada" } as const;
let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;

afterEach(async () => {
  await fake?.core.stop();
  fake = undefined;
  dir[Symbol.dispose]();
});

function hooks(): SessionHooks {
  mkdirSync(join(dir.path, "sessions"), { recursive: true });
  return { data: dir.path, makeDriver: fakeFactory(), note: () => {} };
}

const titles = (s: Session) =>
  s.events.filter((e) => e.type === "session_titled").map((e) => [e.by.kind, e.type === "session_titled" && e.title]);

test("an untitled session takes its first prompt's first line, once", async () => {
  dir = tempDir();
  const s = Session.create("s1", dir.path, "", USER, hooks());
  expect(s.info().title).toBe("");
  const seq = s.prompt(USER, undefined, "\n   hello parser  \nso it handles tabs");
  expect(s.events[seq + 1]).toMatchObject({ type: "session_titled", title: "hello parser", by: { kind: "core" } });
  await Bun.sleep(20);
  s.prompt(USER, undefined, "hello again");
  await Bun.sleep(20);
  expect(titles(s)).toEqual([["core", "hello parser"]]);
  expect(s.info().title).toBe("hello parser");
  await s.close();
});

test("a long first line is cut at 80 characters. A title given at creation is kept", async () => {
  dir = tempDir();
  const s = Session.create("s1", dir.path, "", USER, hooks());
  s.prompt(USER, undefined, "é".repeat(100));
  expect(s.info().title).toBe("é".repeat(80));
  const named = Session.create("s2", dir.path, "Named", USER, hooks());
  named.prompt(USER, undefined, "hello");
  expect(titles(named)).toEqual([]);
  expect(named.info().title).toBe("Named");
  await s.close();
  await named.close();
});

test("a person's title is trimmed to one line, wins over the first prompt, and survives reopening", async () => {
  dir = tempDir();
  const s = Session.create("s1", dir.path, "", USER, hooks());
  expect(() => s.setTitle(USER, "  \n ")).toThrow(expect.objectContaining({ code: "bad_request" }));
  s.setTitle(USER, "  My work \nsecond line");
  await s.close();
  const reopened = Session.open("s1", hooks());
  expect(reopened.info().title).toBe("My work");
  reopened.prompt(USER, undefined, "hello");
  expect(titles(reopened)).toEqual([["user", "My work"]]);
  await reopened.close();
});

test("an untitled session reopened before any prompt is titled by the first prompt after", async () => {
  dir = tempDir();
  await Session.create("s1", dir.path, "", USER, hooks()).close();
  const reopened = Session.open("s1", hooks());
  reopened.prompt(USER, undefined, "after restart");
  expect(titles(reopened)).toEqual([["core", "after restart"]]);
  await reopened.close();
});

test("set_title over the socket pushes the new title, and the transcript follows it", async () => {
  dir = tempDir();
  fake = await startFake(dir.path);
  const c: Watched = await fake.client();
  const { session } = await c.request({ type: "create_session", cwd: dir.path });
  expect(session.title).toBe("");
  await c.request({ type: "attach", session: session.id, from: 0 });
  const { seq } = await c.request({ type: "prompt", session: session.id, text: "hello" });
  await c.waitFor(isEvent("agent_state", (e) => e.seq > seq && e.state === "ready"));
  await c.request({ type: "set_title", session: session.id, title: "Greeting" });
  await expect(c.request({ type: "set_title", session: session.id, title: " " })).rejects.toMatchObject({
    code: "bad_request",
  });
  await c.waitFor(isEvent("session_titled", (e) => e.title === "Greeting"));
  await Bun.sleep(5);
  const pushed = c.statuses
    .flatMap((s) => (s.type === "session" ? [s.session.title] : []))
    .filter((t, i, all) => t !== all[i - 1]);
  expect(pushed).toEqual(["", "hello", "Greeting"]);
  const t = new Transcript();
  for (const u of c.seen) t.apply(u);
  expect(t.title).toBe("Greeting");
});

test("a backend's title replaces the automatic one, and a later one replaces it, but never a person's", async () => {
  dir = tempDir();
  const s = Session.create("s1", dir.path, "", USER, hooks());
  s.prompt(USER, undefined, "titled Capital of France");
  await Bun.sleep(30);
  s.prompt(USER, undefined, "titled Capital of France");
  await Bun.sleep(30);
  s.prompt(USER, undefined, "titled  Paris questions ");
  await Bun.sleep(30);
  expect(titles(s)).toEqual([
    ["core", "titled Capital of France"],
    ["agent", "Capital of France"],
    ["agent", "Paris questions"],
  ]);
  s.setTitle(USER, "Mine");
  s.prompt(USER, undefined, "titled Something else");
  await Bun.sleep(30);
  expect(s.info().title).toBe("Mine");
  await s.close();
  const reopened = Session.open("s1", hooks());
  reopened.prompt(USER, undefined, "titled After restart");
  await Bun.sleep(30);
  expect(reopened.info().title).toBe("Mine");
  await reopened.close();
});

test("a title given at creation is never replaced by the backend's", async () => {
  dir = tempDir();
  const s = Session.create("s1", dir.path, "Named", USER, hooks());
  s.prompt(USER, undefined, "titled Other");
  await Bun.sleep(30);
  expect(titles(s)).toEqual([]);
  await s.close();
});
