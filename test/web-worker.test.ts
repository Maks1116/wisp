import { expect, test } from "bun:test";
import { serveWorker, type WorkerSelf } from "../src/web/worker.ts";

const BASE = "https://relay.example/";
const SCOPE = `${BASE}push/ab12cd34/`;

type Win = { url: string; visibilityState: string; focused?: boolean; messages: unknown[]; focused_: number };

/** A service worker's global, faked: it records what the worker shows, closes, opens and says. */
function fakeSelf(windows: Omit<Win, "messages" | "focused_">[] = []) {
  const listeners: Record<string, (e: never) => void> = {};
  const shown: {
    title: string;
    options: { body: string; tag?: string; data: unknown; icon: string };
    closed: boolean;
  }[] = [];
  const opened: string[] = [];
  const subscribed: unknown[] = [];
  const wins: Win[] = windows.map((w) => ({ ...w, messages: [], focused_: 0 }));
  const self: WorkerSelf = {
    location: { href: `${BASE}sw.js` },
    registration: {
      scope: SCOPE,
      showNotification: async (title, options) => void shown.push({ title, options, closed: false }),
      getNotifications: async (filter) =>
        shown
          .filter((n) => !n.closed && (!filter?.tag || n.options.tag === filter.tag))
          .map((n) => ({ tag: n.options.tag ?? "", data: n.options.data, close: () => (n.closed = true) })),
      pushManager: {
        subscribe: async (o) => {
          subscribed.push(o);
          return {};
        },
      },
    },
    clients: {
      matchAll: async () =>
        wins.map((w) => ({
          url: w.url,
          visibilityState: w.visibilityState,
          focused: w.focused,
          focus: async () => w.focused_++,
          postMessage: (m: unknown) => w.messages.push(m),
        })),
      openWindow: async (url) => void opened.push(url),
      claim: async () => {},
    },
    skipWaiting: async () => {},
    addEventListener: (type, listener) => {
      listeners[type] = listener;
    },
  };
  serveWorker(self, async (short) => (short === "ab12cd34" ? "home" : undefined));
  async function fire(type: string, event: object) {
    const waits: Promise<unknown>[] = [];
    listeners[type]!({ ...event, waitUntil: (p: Promise<unknown>) => waits.push(p) } as never);
    await Promise.all(waits);
  }
  const push = (body: unknown) =>
    fire("push", { data: { text: () => (typeof body === "string" ? body : JSON.stringify(body)) } });
  return { fire, push, shown, opened, subscribed, wins, listeners };
}

const NEEDS = {
  v: 1,
  kind: "needs_you",
  session: "s1",
  title: "refactor parser",
  core: "ab12cd34",
  tag: "wisp-ab12cd34-s1",
};

test("a push shows a short notification under the name this device gives the core, tagged per session", async () => {
  const w = fakeSelf();
  await w.push(NEEDS);
  await w.push({ ...NEEDS, kind: "completed", core: "ffff0000", tag: "wisp-ffff0000-s1" });
  expect(w.shown.map((n) => [n.title, n.options.body, n.options.tag, n.options.data, n.options.icon])).toEqual([
    [
      "wisp on home",
      "refactor parser needs you",
      "wisp-ab12cd34-s1",
      { core: "ab12cd34", session: "s1" },
      `${BASE}icon-192.png`,
    ],
    [
      "wisp on ffff0000",
      "refactor parser is done",
      "wisp-ffff0000-s1",
      { core: "ffff0000", session: "s1" },
      `${BASE}icon-192.png`,
    ],
  ]);
});

test("each kind reads as a plain sentence, and a push it cannot read still shows something", async () => {
  const w = fakeSelf();
  for (const kind of ["failed", "limit", "switched"]) await w.push({ ...NEEDS, kind });
  await w.push({ v: 1, kind: "test", core: "ab12cd34", tag: "wisp-ab12cd34-test" });
  await w.push({ ...NEEDS, title: "" });
  for (const strange of [{ ...NEEDS, v: 2 }, { ...NEEDS, kind: "party" }, "not json", ""]) await w.push(strange);
  expect(w.shown.map((n) => `${n.title}: ${n.options.body}`)).toEqual([
    "wisp on home: refactor parser failed",
    "wisp on home: refactor parser hit an account limit",
    "wisp on home: refactor parser moved to another account at its limit",
    "wisp on home: a test notification, as you asked",
    "wisp on home: a session needs you",
    "wisp: wisp has something for you",
    "wisp: wisp has something for you",
    "wisp: wisp has something for you",
    "wisp: wisp has something for you",
  ]);
  expect(w.shown.slice(-4).every((n) => n.options.tag === undefined)).toBe(true);
});

test("when a visible page is on that session the notification is still shown, then closed at once", async () => {
  const w = fakeSelf([{ url: `${BASE}?core=ab12cd34&session=s1`, visibilityState: "visible" }]);
  await w.push(NEEDS);
  await w.push({ ...NEEDS, session: "s2", tag: "wisp-ab12cd34-s2" });
  expect(w.shown.map((n) => [n.options.tag, n.closed])).toEqual([
    ["wisp-ab12cd34-s1", true],
    ["wisp-ab12cd34-s2", false],
  ]);
  const hidden = fakeSelf([{ url: `${BASE}?core=ab12cd34&session=s1`, visibilityState: "hidden" }]);
  await hidden.push(NEEDS);
  expect(hidden.shown[0]!.closed).toBe(false);
});

test("a tap tells an open page which session to show and focuses it, or opens one on it", async () => {
  const w = fakeSelf([
    { url: `${BASE}`, visibilityState: "hidden" },
    { url: `${BASE}?core=ab12cd34&session=s9`, visibilityState: "visible", focused: true },
  ]);
  let closed = 0;
  await w.fire("notificationclick", {
    notification: { data: { core: "ab12cd34", session: "s1" }, close: () => closed++ },
  });
  expect(closed).toBe(1);
  expect(w.wins.map((x) => [x.messages, x.focused_])).toEqual([
    [[], 0],
    [[{ type: "wisp-open", core: "ab12cd34", session: "s1" }], 1],
  ]);
  const none = fakeSelf();
  await none.fire("notificationclick", {
    notification: { data: { core: "ab12cd34", session: "s1" }, close: () => {} },
  });
  await none.fire("notificationclick", { notification: { data: {}, close: () => {} } });
  expect(none.opened).toEqual([`${BASE}?core=ab12cd34&session=s1`, `${BASE}?core=ab12cd34`]);
});

test("a rotated subscription is renewed with the same key where the browser did not, and open pages are told", async () => {
  const key = new Uint8Array([4, 1, 2]).buffer;
  const w = fakeSelf([{ url: BASE, visibilityState: "hidden" }]);
  await w.fire("pushsubscriptionchange", { oldSubscription: { options: { applicationServerKey: key } } });
  await w.fire("pushsubscriptionchange", {
    oldSubscription: { options: { applicationServerKey: key } },
    newSubscription: {},
  });
  expect(w.subscribed).toEqual([{ userVisibleOnly: true, applicationServerKey: key }]);
  expect(w.wins[0]!.messages).toEqual([{ type: "wisp-resubscribed" }, { type: "wisp-resubscribed" }]);
});

test("a new worker takes over at once and has no fetch handler", () => {
  const w = fakeSelf();
  expect(Object.keys(w.listeners).sort()).toEqual([
    "activate",
    "install",
    "notificationclick",
    "push",
    "pushsubscriptionchange",
  ]);
});

test("a tap whose data is not a short key and a plain session id opens the worker's own core, and a push with no data still shows", async () => {
  const w = fakeSelf([{ url: BASE, visibilityState: "visible" }]);
  for (const data of [
    { core: "a", session: "s1" },
    { core: "AB12CD34" },
    { core: "ab12cd34/../x" },
    { core: { toString: () => "ab12cd34" } },
    { core: "ab12cd34", session: "<img src=x>" },
    { core: "ab12cd34", session: "s".repeat(65) },
    null,
  ])
    await w.fire("notificationclick", { notification: { data, close: () => {} } });
  expect(w.wins[0]!.messages).toEqual(Array(7).fill({ type: "wisp-open", core: "ab12cd34" }));
  await w.fire("push", { data: null });
  await w.fire("push", {});
  await w.push({ ...NEEDS, core: "a" });
  await w.push({ ...NEEDS, session: "s/../1" });
  expect(w.shown.map((n) => `${n.title}: ${n.options.body}`)).toEqual(
    Array(4).fill("wisp: wisp has something for you"),
  );
});

test("a session nobody titled reads naturally in every kind", async () => {
  const w = fakeSelf();
  for (const kind of ["needs_you", "completed", "failed", "limit", "switched"])
    await w.push({ ...NEEDS, kind, title: "a session in wisp" });
  await w.push({ ...NEEDS, title: "a session" });
  expect(w.shown.map((n) => n.options.body)).toEqual([
    "a session in wisp needs you",
    "a session in wisp is done",
    "a session in wisp failed",
    "a session in wisp hit an account limit",
    "a session in wisp moved to another account at its limit",
    "a session needs you",
  ]);
});
