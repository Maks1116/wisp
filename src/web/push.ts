import type { KnownCore } from "../client/cores.ts";
import { ALL_KINDS, fromBase64url, KIND_NAMES, pushInfo, pushKinds, pushSubscribe, pushTest, pushUnsubscribe, scopeFor, sessionTag, type Kinds, type PushInfo, type PushTested } from "./push-shapes.ts";
import type { Store } from "./store.ts";

export type Permission = "default" | "granted" | "denied";
export type Sub = { endpoint: string; options: { applicationServerKey: ArrayBuffer | null }; toJSON(): unknown; unsubscribe(): Promise<boolean> };
export type Registration = {
  scope: string;
  pushManager: { getSubscription(): Promise<Sub | null>; subscribe(options: { userVisibleOnly: true; applicationServerKey: Uint8Array }): Promise<Sub> };
  getNotifications(filter: { tag: string }): Promise<{ close(): void }[]>;
  unregister(): Promise<boolean>;
  update(): Promise<unknown>;
};

/** What the browser offers, as push needs it. The page fills it from `navigator`. */
export type Platform = {
  secure: boolean;
  worker: boolean;
  push: boolean;
  notification: boolean;
  ios: boolean;
  standalone: boolean;
  permission(): Permission;
  requestPermission(): Promise<Permission>;
  registration(scope: string): Promise<Registration | undefined>;
  register(scope: string): Promise<Registration>;
  registrations(): Promise<Registration[]>;
};

export type PushStatus = "unsupported" | "home-screen" | "blocked" | "off" | "asking" | "on" | "failed";
export type PushView = { status: PushStatus; reason?: string; kinds: Kinds; cores: Record<string, string> };
type Kept = { on: boolean; kinds: Kinds };

/** What stops push here before anything is asked, if anything. */
export function blocker(p: Platform): { status: PushStatus; reason?: string } | undefined {
  if (p.ios && !p.standalone) return { status: "home-screen" };
  if (!p.secure) return { status: "unsupported", reason: "Notifications need this page over https." };
  if (!p.worker || !p.push || !p.notification) return { status: "unsupported", reason: p.ios ? "Notifications need iOS 16.4 or later." : "This browser cannot show notifications from a page." };
  if (p.permission() === "denied") return { status: "blocked" };
  return undefined;
}

export type PushDeps = {
  view: PushView;
  cores(): KnownCore[];
  store: Store;
  platform: Platform;
  /** The page's own address, where the worker's scopes live. */
  base: string;
  /** Sends a request to a core, over the attached channel or one of its own. */
  ask(core: KnownCore, body: object): Promise<unknown>;
  said(text: string, level?: "info" | "warn" | "error"): void;
  changed(): void;
};

/**
 * Notifications, one subscription per core: each core signs its pushes with its own key, and a
 * worker registration holds one subscription, so each core gets a registration of its own scope.
 */
export function startPush(d: PushDeps) {
  const { view, platform } = d;
  const kept = async () => ({ on: false, kinds: ALL_KINDS, ...(await d.store.get<Kept>("push")) });
  const keep = (on: boolean) => d.store.set("push", { on, kinds: view.kinds } satisfies Kept);
  const scope = (core: KnownCore) => scopeFor(d.base, core.key);
  const failed = (error: unknown) => (error as Error)?.message ?? String(error);
  const set = (core: KnownCore, said: string) => ((view.cores[core.name] = said), d.changed());

  async function subscribe(core: KnownCore): Promise<boolean> {
    try {
      const info = (await d.ask(core, pushInfo())) as PushInfo;
      if (!info.available || !info.publicKey) return set(core, info.reason ?? "this computer cannot send notifications"), false;
      const reg = (await platform.registration(scope(core))) ?? (await platform.register(scope(core)));
      const key = fromBase64url(info.publicKey);
      let sub = await reg.pushManager.getSubscription();
      if (sub && !same(sub.options.applicationServerKey, key)) sub = (await sub.unsubscribe(), null);
      sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      let now = info.endpoints.includes(sub.endpoint) ? info : ((await d.ask(core, pushSubscribe(sub.toJSON() as never))) as PushInfo);
      for (const stale of now.endpoints.filter((e) => e !== sub.endpoint)) now = (await d.ask(core, pushUnsubscribe(stale))) as PushInfo;
      if (KIND_NAMES.some((k) => now.kinds[k] !== view.kinds[k])) await d.ask(core, pushKinds(view.kinds));
      return set(core, "on"), true;
    } catch (error) {
      return set(core, failed(error)), false;
    }
  }

  async function drop(core: KnownCore) {
    const reg = await platform.registration(scope(core)).catch(() => undefined);
    await (await reg?.pushManager.getSubscription())?.unsubscribe().catch(() => false);
    await reg?.unregister().catch(() => false);
    delete view.cores[core.name];
  }

  let booting: Promise<void> | undefined;
  async function boot() {
    const k = await kept();
    view.kinds = k.kinds;
    const stop = blocker(platform);
    view.status = stop?.status ?? (k.on ? "on" : "off");
    view.reason = stop?.reason;
    if (!stop && k.on) {
      const scopes = new Set(d.cores().map(scope));
      for (const reg of await platform.registrations().catch(() => [])) void (scopes.has(reg.scope) ? reg.update() : reg.unregister()).catch(() => undefined);
    }
    d.changed();
  }

  return {
    /** Shows the state kept from before, tidies registrations, and renews the workers. */
    boot: () => (booting = boot()),
    /** From a tap: the browser's question must be asked before anything is awaited. */
    async turnOn() {
      if (blocker(platform)) return;
      const asked = platform.permission() === "granted" ? Promise.resolve<Permission>("granted") : platform.requestPermission();
      view.status = "asking";
      d.changed();
      const answer = await asked.catch((): Permission => "default");
      if (answer !== "granted") {
        view.status = answer === "denied" ? "blocked" : "off";
        view.reason = answer === "denied" ? undefined : "The browser's question was closed without an answer. Tap again to be asked again.";
        return d.changed();
      }
      let any = false;
      for (const core of d.cores()) any = (await subscribe(core)) || any;
      const first = d.cores().map((c) => view.cores[c.name]).find((s) => s && s !== "on");
      view.status = any || !d.cores().length ? "on" : "failed";
      view.reason = any ? undefined : first;
      await keep(any || !d.cores().length);
      d.changed();
    },
    async turnOff() {
      await keep(false);
      await Promise.allSettled(d.cores().map(async (core) => (await drop(core), await d.ask(core, pushUnsubscribe()))));
      view.status = "off";
      view.reason = undefined;
      d.changed();
    },
    async toggle(kind: keyof Kinds) {
      view.kinds = { ...view.kinds, [kind]: !view.kinds[kind] };
      await keep(view.status === "on");
      d.changed();
      const on = d.cores().filter((c) => view.cores[c.name] === "on");
      await Promise.allSettled(on.map((core) => d.ask(core, pushKinds(view.kinds)).catch((e) => set(core, failed(e)))));
    },
    async test(core: KnownCore) {
      try {
        const r = (await d.ask(core, pushTest())) as PushTested;
        d.said(r.delivered ? `${core.name} sent a test notification` : `${core.name} could not deliver a test notification`, r.delivered ? "info" : "warn");
      } catch (error) {
        d.said(`${core.name} could not send a test: ${failed(error)}`, "error");
      }
    },
    /** A core connected: if notifications are on, make sure it holds this browser's subscription. */
    async connected(core: KnownCore) {
      await booting;
      if (view.status === "on" && platform.permission() === "granted") await subscribe(core);
    },
    /** A core is forgotten: its registration goes, and with it the subscription. */
    forget: drop,
    /** The page shows this session: its notifications are old news. */
    async seen(core: KnownCore, session: string) {
      const reg = await platform.registration(scope(core)).catch(() => undefined);
      for (const n of (await reg?.getNotifications({ tag: sessionTag(core.key, session) }).catch(() => [])) ?? []) n.close();
    },
  };
}

export type Push = ReturnType<typeof startPush>;

function same(a: ArrayBuffer | null, b: Uint8Array) {
  if (!a || a.byteLength !== b.length) return false;
  const x = new Uint8Array(a);
  return x.every((v, i) => v === b[i]);
}

export const initialPush = (): PushView => ({ status: "off", kinds: ALL_KINDS, cores: {} });
