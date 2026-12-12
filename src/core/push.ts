import type { Event, PushKinds, PushPayload, PushSubscriptionInput, Result, SessionId } from "../protocol.ts";
import { fromBase64Url, toBase64Url, toHex } from "../wire/bytes.ts";
import { printable } from "../wire/text.ts";
import type { RemoteConfig } from "./config.ts";
import type { DeviceStore, PushSub } from "./devices.ts";
import { WispError } from "./session.ts";
import { encryptPush, vapidAuthorization, vapidKey, type VapidKey } from "./webpush.ts";

/**
 * The push services a device may name, and the only hosts the core will post to: Chrome and
 * Android (FCM), Firefox, Safari, and Edge on Windows. A leading dot takes any host under it.
 * `[remote] pushHosts` adds more.
 */
export const PUSH_HOSTS = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com", ".notify.windows.com"];
export const MAX_SUBSCRIPTIONS = 4;
export const DEFAULT_KINDS: PushKinds = { needs_you: true, completed: true, failed: true, limits: true };
/** `coalesceMs`: a session's events within this time make one push. Then the post's deadline and the most of its answer read. */
export type PushTiming = { coalesceMs: number; timeoutMs: number; maxResponse: number };
export const PUSH_TIMING: PushTiming = { coalesceMs: 2000, timeoutMs: 10_000, maxResponse: 4096 };

type Kind = PushPayload["kind"];
/** When several things happened in one window, the push says the one that matters most. */
const PRIORITY: Kind[] = ["needs_you", "switched", "limit", "failed", "completed"];
const SETTING: Record<Kind, keyof PushKinds | undefined> = { needs_you: "needs_you", switched: "limits", limit: "limits", failed: "failed", completed: "completed", test: undefined };

/** Why the core will not post to `endpoint`, or undefined. `testHosts` (host:port) may use http: tests only. */
export function endpointProblem(endpoint: string, extraHosts: string[] = [], testHosts: string[] = []): string | undefined {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return "a push endpoint must be an https:// address";
  }
  if (url.username || url.password) return "a push endpoint must not carry a user name";
  if (testHosts.includes(url.host)) return undefined;
  if (url.protocol !== "https:") return "a push endpoint must be an https:// address";
  const host = url.hostname.toLowerCase();
  const known = [...PUSH_HOSTS, ...extraHosts].some((h) => (h.startsWith(".") ? host.endsWith(h) : host === h));
  if (!known || url.port) return `${printable(host)} is not a known push service: add it to [remote] pushHosts only if you trust it`;
  return undefined;
}

/**
 * Web Push from the core, straight to each browser's push service: the device's own subscriptions,
 * the kinds it wants, and pushes for what happens in sessions it is not looking at.
 */
export function pushService(o: {
  data: string;
  store: () => DeviceStore | undefined;
  coreKey: () => Uint8Array | undefined;
  config: () => RemoteConfig;
  note(line: string): void;
  /** Whether the device has a live connection attached to the session now. */
  attached(device: string, session: SessionId): boolean;
  timing?: Partial<PushTiming>;
  /** Tests only: host:port of a fake push service, allowed over http. */
  testHosts?: string[];
}) {
  const timing = { ...PUSH_TIMING, ...o.timing };
  let key: Promise<VapidKey> | undefined;
  const asks = new Map<SessionId, Set<string>>();
  const pending = new Map<SessionId, { kinds: Set<Kind>; title: string; timer: ReturnType<typeof setTimeout> }>();
  let failures = { since: 0, count: 0 };

  /** Who push services may contact, never an email: the relay's https address, or `pushContact`. */
  function contact(): string | undefined {
    const { relay, pushContact } = o.config();
    if (relay) return `https://${new URL(relay).host}`;
    return pushContact;
  }

  async function ready(): Promise<{ key: VapidKey; sub: string } | { reason: string }> {
    const sub = contact();
    if (!sub) return { reason: "push needs an https address the push services may contact: set [remote] relay, or [remote] pushContact" };
    try {
      return { key: await (key ??= vapidKey(o.data)), sub };
    } catch (error) {
      key = undefined;
      return { reason: (error as Error).message };
    }
  }

  function own(device: string) {
    const push = o.store()?.push(device);
    if (!push) throw new WispError("forbidden", "this device is no longer paired");
    return push;
  }

  async function info(device: string): Promise<Result> {
    const push = own(device);
    const r = await ready();
    return {
      type: "push_info",
      available: "key" in r,
      ...("key" in r ? { publicKey: toBase64Url(r.key.publicKey) } : { reason: r.reason }),
      kinds: { ...DEFAULT_KINDS, ...push.kinds },
      endpoints: push.subs.map((s) => s.endpoint),
    };
  }

  function subscribe(device: string, input: PushSubscriptionInput): Promise<Result> {
    const endpoint = input?.endpoint;
    const p256dh = typeof input?.keys?.p256dh === "string" ? fromBase64Url(input.keys.p256dh.replace(/=+$/, "")) : undefined;
    const auth = typeof input?.keys?.auth === "string" ? fromBase64Url(input.keys.auth.replace(/=+$/, "")) : undefined;
    if (typeof endpoint !== "string" || endpoint.length > 2048) throw new WispError("bad_request", "a subscription needs an endpoint");
    const problem = endpointProblem(endpoint, o.config().pushHosts, o.testHosts);
    if (problem) throw new WispError("bad_request", problem);
    if (p256dh?.length !== 65 || p256dh[0] !== 4 || auth?.length !== 16) throw new WispError("bad_request", "a subscription needs keys.p256dh (a P-256 point) and keys.auth (16 bytes), in base64url");
    const push = own(device);
    const subs = push.subs.filter((s) => s.endpoint !== endpoint);
    subs.push({ endpoint, p256dh: toBase64Url(p256dh), auth: toBase64Url(auth), added: Date.now() });
    o.store()!.setPush(device, { ...push, subs: subs.slice(-MAX_SUBSCRIPTIONS) });
    return info(device);
  }

  function unsubscribe(device: string, endpoint?: string): Promise<Result> {
    const push = own(device);
    o.store()!.setPush(device, { ...push, subs: endpoint === undefined ? [] : push.subs.filter((s) => s.endpoint !== endpoint) });
    return info(device);
  }

  function setKinds(device: string, kinds: Partial<PushKinds>): Promise<Result> {
    if (!kinds || typeof kinds !== "object") throw new WispError("bad_request", "push_kinds needs kinds");
    const change: Partial<PushKinds> = {};
    for (const [k, v] of Object.entries(kinds)) {
      if (!(k in DEFAULT_KINDS) || typeof v !== "boolean") throw new WispError("bad_request", `${printable(k, 20)} is not a push kind to turn on or off`);
      change[k as keyof PushKinds] = v;
    }
    const push = own(device);
    o.store()!.setPush(device, { ...push, kinds: { ...push.kinds, ...change } });
    return info(device);
  }

  /** At most five failure lines a minute: a push service down must not fill the log. */
  function failed(line: string) {
    const now = Date.now();
    if (now - failures.since > 60_000) failures = { since: now, count: 0 };
    if (++failures.count <= 5) o.note(line);
    else if (failures.count === 6) o.note("push: more failures this minute are not logged");
  }

  /** Posts one push. True when the service took it. A subscription the service says is gone is removed. */
  async function deliver(device: string, sub: PushSub, payload: PushPayload, urgency: string): Promise<boolean> {
    const r = await ready();
    if (!("key" in r)) return false;
    // The endpoint's path is a secret of the subscription: only its origin goes to the log.
    let where = "a push service";
    try {
      const url = new URL(sub.endpoint);
      where = url.origin;
      if (endpointProblem(sub.endpoint, o.config().pushHosts, o.testHosts)) return (failed(`push: ${printable(where)} is not an allowed push service now, for device ${device}`), false);
      const body = await encryptPush(new TextEncoder().encode(JSON.stringify(payload)), { p256dh: fromBase64Url(sub.p256dh)!, auth: fromBase64Url(sub.auth)! });
      const topic = toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload.tag)))).slice(0, 32);
      const response = await fetch(url, {
        method: "POST",
        redirect: "manual",
        signal: AbortSignal.timeout(timing.timeoutMs),
        headers: {
          Authorization: await vapidAuthorization(sub.endpoint, r.sub, r.key),
          "Content-Encoding": "aes128gcm",
          "Content-Type": "application/octet-stream",
          TTL: payload.kind === "test" ? "60" : String(12 * 3600),
          Urgency: urgency,
          Topic: topic,
        },
        body,
      });
      const answer = await readCapped(response, timing.maxResponse);
      if (response.status >= 200 && response.status < 300) return true;
      if (response.status === 404 || response.status === 410) {
        const push = o.store()?.push(device);
        if (push) o.store()!.setPush(device, { ...push, subs: push.subs.filter((s) => s.endpoint !== sub.endpoint) });
        failed(`push: ${where} says a subscription of device ${device} is gone: removed`);
        return false;
      }
      failed(`push: ${where} refused a push for device ${device}: ${response.status} ${printable(answer, 120)}`);
    } catch (error) {
      failed(`push: could not reach ${printable(where)} for device ${device}: ${printable((error as Error).message, 120)}`);
    }
    return false;
  }

  async function test(device: string): Promise<Result> {
    const push = own(device);
    const r = await ready();
    if (!("key" in r)) throw new WispError("unsupported", r.reason);
    const core = toHex(o.coreKey() ?? new Uint8Array(4)).slice(0, 8);
    const payload: PushPayload = { v: 1, kind: "test", title: "test", core, tag: `wisp-${core}-test` };
    const results = await Promise.all(push.subs.map((s) => deliver(device, s, payload, "normal")));
    return { type: "push_tested", delivered: results.filter(Boolean).length, failed: results.filter((ok) => !ok).length };
  }

  /** Sends what a session's window gathered, to every device that wants it and is not looking. */
  function flush(session: SessionId) {
    const p = pending.get(session);
    pending.delete(session);
    if (!p) return;
    // A question answered within the window is no longer news.
    if (!asks.get(session)?.size) p.kinds.delete("needs_you");
    const kind = PRIORITY.find((k) => p.kinds.has(k));
    const store = o.store();
    if (!kind || !store) return;
    const core = toHex(o.coreKey() ?? new Uint8Array(4)).slice(0, 8);
    const title = o.config().pushTitles === false || !p.title ? "a session" : p.title.slice(0, 80);
    const payload: PushPayload = { v: 1, kind, session, title, core, tag: `wisp-${core}-${session}` };
    for (const { id, push } of store.pushing()) {
      if (!{ ...DEFAULT_KINDS, ...push.kinds }[SETTING[kind]!] || o.attached(id, session)) continue;
      for (const sub of push.subs) void deliver(id, sub, payload, kind === "needs_you" ? "high" : "normal");
    }
  }

  function mark(session: SessionId, title: string, kind: Kind) {
    const p = pending.get(session);
    if (p) {
      p.kinds.add(kind);
      p.title = title;
      return;
    }
    pending.set(session, { kinds: new Set([kind]), title, timer: setTimeout(() => flush(session), timing.coalesceMs) });
  }

  /** An event recorded in a session: what may become a push. Cheap for every other event. */
  function event(session: SessionId, title: string, e: Event) {
    if (e.type === "asked") {
      let open = asks.get(session);
      if (!open) asks.set(session, (open = new Set()));
      open.add(e.ask);
      return mark(session, title, "needs_you");
    }
    if (e.type === "answered") {
      asks.get(session)?.delete(e.ask);
      if (!asks.get(session)?.size) asks.delete(session);
      return;
    }
    if (e.type === "turn_ended" && e.reason !== "cancelled") return mark(session, title, e.reason === "completed" ? "completed" : "failed");
    if (e.type === "agent_profile" && e.reason) return mark(session, title, "switched");
  }

  return {
    info,
    subscribe,
    unsubscribe,
    setKinds,
    test,
    event,
    /** An account of a session's agent reached its limit during a turn. */
    limit: (session: SessionId, title: string) => mark(session, title, "limit"),
    stop() {
      for (const p of pending.values()) clearTimeout(p.timer);
      pending.clear();
    },
  };
}

/** Reads at most `max` bytes of an answer as text, and drops the rest unread. */
async function readCapped(response: Response, max: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < max) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value.subarray(0, max - size));
    size += value.length;
  }
  void reader.cancel().catch(() => {});
  return new TextDecoder().decode(Buffer.concat(chunks));
}

export type PushService = ReturnType<typeof pushService>;
