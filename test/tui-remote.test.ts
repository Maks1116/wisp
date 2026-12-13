import { expect, test } from "bun:test";
import { CoreError, connect, unixSocket } from "../src/client/connection.ts";
import { MAX_LINE } from "../src/protocol.ts";
import { fit, imageSender } from "../src/tui/kitty.ts";
import { startLink } from "../src/tui/link.ts";
import { initialState } from "../src/tui/state.ts";
import { frame } from "../src/tui/views/frame.ts";
import { startFake, tempDir } from "./support/harness.ts";
import { testSettings } from "./support/tui.ts";
import { remoteCore } from "./support/tui-remote.ts";

async function linked(local = false) {
  const core = remoteCore({ local });
  const state = initialState(
    testSettings({ layout: { sidebarShown: false } }),
    { width: 90, height: 24 },
    "/home/me/laptop-folder",
    "/home/me",
  );
  state.graphics = { ...state.graphics, supported: true };
  const link = startLink(state, { connect: () => connect(core.dial, "test"), changed: () => {} });
  // A remote client opens the core's session and fetches its picture. A local one opens none.
  const ready = () => (local ? state.sessions.length > 0 : !!state.views.get("s1")?.transcript.turns.length);
  for (let waited = 0; waited < 2000 && !ready(); waited += 5) await Bun.sleep(5);
  await Bun.sleep(20);
  return { core, state, link };
}

test("any transport of whole lines carries the protocol, the Unix socket being one", async () => {
  using dir = tempDir();
  const fake = await startFake(dir.path);
  try {
    const c = await connect(unixSocket(fake.socket), "test");
    expect(c.welcome.local).toBe(true);
    expect((await c.request({ type: "list_sessions" })).type).toBe("sessions");
    c.close();
  } finally {
    await fake.core.stop();
  }
});

test("a request too large is refused here at once, and an error answering no request is a push", async () => {
  const core = remoteCore();
  const c = await connect(core.dial, "test");
  const big = c.request({ type: "prompt", session: "s1", text: "x".repeat(MAX_LINE) });
  expect(big).rejects.toEqual(new CoreError("too_large", `a message may be at most ${MAX_LINE} bytes`));
  expect(core.requests).toEqual([]);
  core.push({ type: "error", code: "too_large", message: "a message may be at most 4194304 bytes" });
  const pushed = await c.status[Symbol.asyncIterator]().next();
  expect(pushed.value).toMatchObject({ type: "error", code: "too_large" });
  expect((await c.request({ type: "read_image", session: "s1", path: "/p.png" })).mime).toBe("image/png");
});

test("elsewhere, the core's folder and home stand in for this machine's, and an id-less error is a notice", async () => {
  const { state, core, link } = await linked();
  expect(state.local).toBe(false);
  expect(state.device).toEqual({ id: "d1", name: "phone" });
  expect(state.newCwd).toBe("/srv/core-home/started");
  expect(state.home).toBe("/srv/core-home");
  core.push({
    type: "error",
    code: "too_large",
    message: "a message may be at most 4194304 bytes: send fewer or smaller images",
  });
  await Bun.sleep(10);
  expect(state.notice).toMatchObject({
    text: "a message may be at most 4194304 bytes: send fewer or smaller images",
    role: "warn",
  });
  link.stop();
});

test("elsewhere, a picture's bytes come by read_image once and are sent to the terminal, not its path", async () => {
  const { state, core, link } = await linked();
  const asked = core.requests.filter((r) => r.type === "read_image");
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatchObject({ session: "s1", path: "/srv/core-home/.local/share/wisp/blobs/s1/c1-0.png" });
  const { images } = frame(state);
  expect(images).toHaveLength(1);
  expect(images[0]!.data).toStartWith("iVBORw0KGgo");
  const sent = imageSender(true).send(images);
  expect(sent).toContain("_Ga=T,U=1,q=2,f=100,");
  expect(sent).not.toContain(",t=f;");
  expect(state.graphics.fetched?.get(images[0]!.path)?.data).toBe(images[0]!.data);
  link.stop();
});

test("elsewhere, a picture whose bytes have not come shows as its line, never by a path the terminal cannot read", () => {
  const state = initialState(testSettings(), { width: 90, height: 24 }, "/x", "/x");
  const g = { ...state.graphics, supported: true, local: false };
  expect(fit({ path: "/srv/a.png", mime: "image/png", width: 2, height: 2 }, g, 10, 10)).toBeUndefined();
  expect(
    fit({ path: "/srv/a.png", mime: "image/png", width: 2, height: 2 }, { ...g, local: true }, 10, 10),
  ).toBeDefined();
});

test("a prompt from a device reads as coming from it, quietly. One from the core's machine is as before", async () => {
  const { state, link } = await linked();
  const s = frame(state).grid;
  expect(s.text()).toContain(" ada  from phone draw a dot");
  expect(s.roleOf("from phone")).toBe("textMute");
  link.stop();
  const local = await linked(true);
  expect(local.state.local).toBe(true);
  expect(local.core.requests.some((r) => r.type === "read_image")).toBe(false);
  local.link.stop();
});

test("core settings go by set_config, and a refusal for a client elsewhere is a plain notice", async () => {
  const { state, core, link } = await linked();
  await link.run({ kind: "setConfig", edits: [{ table: "profiles.work", key: "label", value: "office" }] });
  expect(core.requests.at(-1)).toMatchObject({
    type: "set_config",
    edits: [{ table: "profiles.work", key: "label", value: "office" }],
  });
  expect(state.profiles.find((p) => p.id === "work")?.label).toBe("office");
  await link.run({ kind: "setConfig", edits: [{ table: "profiles.work", drop: true }] });
  expect(state.notice).toMatchObject({ text: "only a client on the core's machine may do that", role: "textDim" });
  expect(state.profiles.some((p) => p.id === "work")).toBe(true);
  link.stop();
});
