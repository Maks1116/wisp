import { expect, test } from "bun:test";
import { dialFailure } from "../src/client/failures.ts";
import { connectOver } from "../src/client/lines.ts";
import { startLink as startTuiLink } from "../src/tui/link.ts";
import { initialState as tuiState } from "../src/tui/state.ts";
import { startLink as startWebLink } from "../src/web/link.ts";
import { initialState as webState } from "../src/web/state.ts";
import { stubCore } from "./support/stub-core.ts";
import { testSettings } from "./support/tui.ts";

const STRANGE = ['{"type":"keepalive","at":1}', "not json", "null", "[]", '{"no":"type"}', '{"type":42}'];
const ANSWERS = { list_sessions: { type: "sessions", sessions: [] }, core_info: { type: "core_info", core: "stub" } };

async function until(check: () => boolean, ms = 3000) {
  for (const end = Date.now() + ms; !check(); await Bun.sleep(5)) if (Date.now() > end) throw new Error("timed out");
}

test("a connection lets lines it does not know go by and keeps answering", async () => {
  const stub = stubCore(ANSWERS);
  const c = await connectOver(stub.dial, "test");
  for (const line of STRANGE) stub.say(line);
  expect(await c.request({ type: "list_sessions" })).toEqual({ type: "sessions", sessions: [] });
  c.close();
});

test("both clients stay connected through message types they have never seen", async () => {
  const web = stubCore(ANSWERS);
  const ws = webState("http://127.0.0.1", [{ name: "home", key: "ab".repeat(32), addresses: ["ws://x/"], added: 1 }]);
  const wl = startWebLink(ws, { dial: () => web.dial, changed: () => {} });
  wl.attachCore("home");
  await until(() => ws.conn.state === "connected");
  for (const line of STRANGE) web.say(line);
  expect(await wl.request({ type: "core_info" })).toMatchObject({ core: "stub" });
  expect(ws.conn.state).toBe("connected");
  expect(ws.notice).toBeUndefined();
  wl.detachCore();

  const tui = stubCore(ANSWERS);
  const ts = tuiState(testSettings(), { width: 80, height: 24 }, "/home/ann", "/home/ann");
  const tl = startTuiLink(ts, { connect: () => connectOver(tui.dial, "test"), changed: () => {}, core: "home" });
  await until(() => ts.connection.state === "connected");
  for (const line of STRANGE) tui.say(line);
  await Bun.sleep(20);
  expect(ts.connection.state).toBe("connected");
  expect(ts.notice).toBeUndefined();
  await tl.stop();
});

test("a channel the core went silent on reads as a plain sentence and both clients connect again at once", async () => {
  expect(dialFailure("the core went silent")).toEqual({
    text: "nothing came from the computer for over a minute, so this connects again",
    retry: "now",
  });
  const web = stubCore(ANSWERS);
  const ws = webState("http://127.0.0.1", [{ name: "home", key: "ab".repeat(32), addresses: ["ws://x/"], added: 1 }]);
  const seen: string[] = [];
  const wl = startWebLink(ws, {
    dial: () => web.dial,
    changed: () => seen.push(`${ws.conn.state} ${"reason" in ws.conn ? ws.conn.reason : ""}`.trim()),
    delays: [60],
  });
  wl.attachCore("home");
  await until(() => ws.conn.state === "connected");
  web.cut("the core went silent");
  await until(() => web.dials() === 2 && ws.conn.state === "connected", 1000);
  expect(seen).toContain("lost nothing came from the computer for over a minute, so this connects again");
  wl.detachCore();

  const tui = stubCore(ANSWERS);
  const ts = tuiState(testSettings(), { width: 80, height: 24 }, "/home/ann", "/home/ann");
  const states: string[] = [];
  const tl = startTuiLink(ts, {
    connect: () => connectOver(tui.dial, "test"),
    changed: () => states.push(JSON.stringify(ts.connection)),
    core: "home",
  });
  await until(() => ts.connection.state === "connected");
  const cutAt = Date.now();
  tui.cut("the core went silent");
  await until(() => tui.dials() === 2 && ts.connection.state === "connected", 1000);
  expect(Date.now() - cutAt).toBeLessThan(200);
  expect(states.some((s) => s.includes("nothing came from the computer for over a minute"))).toBe(true);
  await tl.stop();
});
