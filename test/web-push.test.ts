import { expect, test } from "bun:test";
import type { KnownCore } from "../src/client/cores.ts";
import {
  blocker,
  initialPush,
  type Permission,
  type Platform,
  type Registration,
  type Sub,
  startPush,
} from "../src/web/push.ts";
import { ALL_KINDS, type Kinds, openTarget, type PushInfo } from "../src/web/push-shapes.ts";
import { memoryStore } from "../src/web/store.ts";

const BASE = "https://relay.example/";
const HOME: KnownCore = { name: "home", key: "ab12cd34".repeat(8), addresses: [], added: 1 };
const DESK: KnownCore = { name: "desk", key: "ffff0000".repeat(8), addresses: [], added: 2 };
const VAPID = "BAEC"; // base64url of [4, 1, 2]

/** A browser that hands out registrations and subscriptions, and a core per key that keeps them. */
function world(opts: { permission?: Permission; answer?: Permission; platform?: Partial<Platform> } = {}) {
  let permission = opts.permission ?? "default";
  let n = 0;
  const regs = new Map<string, Registration & { sub: Sub | null; gone: boolean; closed: string[] }>();
  const register = async (scope: string) => {
    const reg = {
      scope,
      sub: null as Sub | null,
      gone: false,
      closed: [] as string[],
      pushManager: {
        getSubscription: async () => reg.sub,
        subscribe: async (o: { applicationServerKey: Uint8Array }) => {
          const endpoint = `https://push.example/${++n}`;
          const sub: Sub = {
            endpoint,
            options: { applicationServerKey: o.applicationServerKey.slice().buffer },
            toJSON: () => ({ endpoint, keys: { p256dh: "P", auth: "A" } }),
            unsubscribe: async () => {
              reg.sub = null;
              return true;
            },
          };
          reg.sub = sub;
          return sub;
        },
      },
      getNotifications: async ({ tag }: { tag: string }) => [{ close: () => reg.closed.push(tag) }],
      unregister: async () => {
        reg.gone = true;
        return regs.delete(scope);
      },
      update: async () => {},
    };
    regs.set(scope, reg);
    return reg;
  };
  const platform: Platform = {
    secure: true,
    worker: true,
    push: true,
    notification: true,
    ios: false,
    standalone: false,
    permission: () => permission,
    requestPermission: async () => (permission = opts.answer ?? "granted"),
    registration: async (scope) => regs.get(scope),
    register,
    registrations: async () => [...regs.values()],
    ...opts.platform,
  };
  const cores = new Map<
    string,
    { available: boolean; reason?: string; endpoints: string[]; kinds: Kinds; asked: string[] }
  >();
  const coreOf = (c: KnownCore) =>
    cores.get(c.key) ?? cores.set(c.key, { available: true, endpoints: [], kinds: ALL_KINDS, asked: [] }).get(c.key)!;
  const ask = async (core: KnownCore, body: object) => {
    const m = body as { type: string; subscription?: { endpoint: string }; endpoint?: string; kinds?: Kinds };
    const c = coreOf(core);
    c.asked.push(m.type);
    if (m.type === "push_subscribe")
      c.endpoints = [...c.endpoints.filter((e) => e !== m.subscription!.endpoint), m.subscription!.endpoint];
    if (m.type === "push_unsubscribe") c.endpoints = m.endpoint ? c.endpoints.filter((e) => e !== m.endpoint) : [];
    if (m.type === "push_kinds") c.kinds = { ...c.kinds, ...m.kinds };
    if (m.type === "push_test") return { type: "push_tested", delivered: c.endpoints.length, failed: 0 };
    return {
      type: "push_info",
      available: c.available,
      ...(c.reason ? { reason: c.reason } : {}),
      ...(c.available ? { publicKey: VAPID } : {}),
      kinds: c.kinds,
      endpoints: c.endpoints,
    } satisfies PushInfo;
  };
  const view = initialPush();
  const said: string[] = [];
  const known = [HOME, DESK];
  const store = memoryStore();
  const push = startPush({
    view,
    cores: () => known,
    store,
    platform,
    base: BASE,
    ask,
    said: (t) => said.push(t),
    changed: () => {},
  });
  return { push, view, regs, coreOf, said, store, known };
}

test("what stops notifications is said before anything is asked", () => {
  const base: Platform = {
    secure: true,
    worker: true,
    push: true,
    notification: true,
    ios: false,
    standalone: false,
    permission: () => "default",
  } as Platform;
  expect(blocker(base)).toBeUndefined();
  expect(blocker({ ...base, ios: true, push: false })).toEqual({ status: "home-screen" });
  expect(blocker({ ...base, ios: true, standalone: true, push: false })).toEqual({
    status: "unsupported",
    reason: "Notifications need iOS 16.4 or later.",
  });
  expect(blocker({ ...base, secure: false })).toEqual({
    status: "unsupported",
    reason: "Notifications need this page over https.",
  });
  expect(blocker({ ...base, worker: false })).toEqual({
    status: "unsupported",
    reason: "This browser cannot show notifications from a page.",
  });
  expect(blocker({ ...base, permission: () => "denied" })).toEqual({ status: "blocked" });
});

test("turning on subscribes once per core, each in a scope of its own, and a second look sends nothing", async () => {
  const w = world();
  await w.push.turnOn();
  expect(w.view.status).toBe("on");
  expect([...w.regs.keys()]).toEqual([`${BASE}push/ab12cd34/`, `${BASE}push/ffff0000/`]);
  expect(w.coreOf(HOME).endpoints).toEqual(["https://push.example/1"]);
  expect(w.coreOf(DESK).endpoints).toEqual(["https://push.example/2"]);
  expect(w.view.cores).toEqual({ home: "on", desk: "on" });
  expect(await w.store.get("push")).toEqual({ on: true, kinds: ALL_KINDS });
  w.coreOf(HOME).asked.length = 0;
  await w.push.connected(HOME);
  expect(w.coreOf(HOME).asked).toEqual(["push_info"]);
});

test("a rotated subscription reaches the core and the old endpoint is dropped there", async () => {
  const w = world();
  await w.push.turnOn();
  const reg = w.regs.get(`${BASE}push/ab12cd34/`)!;
  reg.sub = null;
  await w.push.connected(HOME);
  expect(w.coreOf(HOME).endpoints).toEqual(["https://push.example/3"]);
});

test("a refused question, a closed one and a core without push each say so", async () => {
  const denied = world({ answer: "denied" });
  await denied.push.turnOn();
  expect(denied.view).toMatchObject({ status: "blocked" });
  const closed = world({ answer: "default" });
  await closed.push.turnOn();
  expect(closed.view).toMatchObject({
    status: "off",
    reason: "The browser's question was closed without an answer. Tap again to be asked again.",
  });
  const none = world();
  for (const c of [HOME, DESK])
    Object.assign(none.coreOf(c), { available: false, reason: "this core has no relay and no [remote] pushContact" });
  await none.push.turnOn();
  expect(none.view).toMatchObject({ status: "failed", reason: "this core has no relay and no [remote] pushContact" });
  expect(await none.store.get("push")).toEqual({ on: false, kinds: ALL_KINDS });
});

test("the kinds go to every core that is on, and off unsubscribes here and there", async () => {
  const w = world();
  await w.push.turnOn();
  await w.push.toggle("completed");
  expect(w.coreOf(HOME).kinds).toEqual({ ...ALL_KINDS, completed: false });
  expect(w.coreOf(DESK).kinds).toEqual({ ...ALL_KINDS, completed: false });
  await w.push.test(HOME);
  expect(w.said).toEqual(["home sent a test notification"]);
  await w.push.turnOff();
  expect(w.view.status).toBe("off");
  expect(w.regs.size).toBe(0);
  expect(w.coreOf(HOME).endpoints).toEqual([]);
  expect(await w.store.get("push")).toEqual({ on: false, kinds: { ...ALL_KINDS, completed: false } });
});

test("a forgotten core loses its registration, and seeing a session closes its notifications", async () => {
  const w = world();
  await w.push.turnOn();
  const reg = w.regs.get(`${BASE}push/ab12cd34/`)!;
  await w.push.seen(HOME, "s1");
  expect(reg.closed).toEqual([`wisp-ab12cd34-s1`]);
  await w.push.forget(HOME);
  expect(reg.gone).toBe(true);
  expect(reg.sub).toBeNull();
  expect(w.view.cores).toEqual({ desk: "on" });
});

test("on start the kept state shows, and registrations of cores no longer known go", async () => {
  const w = world({ permission: "granted" });
  await w.push.turnOn();
  w.known.splice(0, 1);
  await w.push.boot();
  await Bun.sleep(1);
  expect(w.view.status).toBe("on");
  expect([...w.regs.keys()]).toEqual([`${BASE}push/ffff0000/`]);
  const ios = world({ platform: { ios: true, push: false } });
  await ios.store.set("push", { on: true, kinds: ALL_KINDS });
  await ios.push.boot();
  expect(ios.view.status).toBe("home-screen");
});

test("a link or a message names a core by exactly its 8 hex short key, and a session by plain characters", () => {
  expect(openTarget("ab12cd34", "201b0a215e27")).toEqual({ core: "ab12cd34", session: "201b0a215e27" });
  expect(openTarget("ab12cd34", null)).toEqual({ core: "ab12cd34" });
  expect(openTarget("ab12cd34", "<script>")).toEqual({ core: "ab12cd34" });
  expect(openTarget("ab12cd34", "x".repeat(65))).toEqual({ core: "ab12cd34" });
  for (const core of ["a", "ab12cd3", "ab12cd345", "AB12CD34", "ab12cd3g", "", null, 12345678, ["ab12cd34"]])
    expect(openTarget(core, "s1")).toBeUndefined();
});
