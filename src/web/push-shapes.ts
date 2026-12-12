// Every shape push shares with the core, in one place: requests, replies and the payload.
import type { PushKinds, PushPayload, PushSubscriptionInput, RequestBody, Result } from "../protocol.ts";

export type Kinds = PushKinds;
export const KIND_NAMES: (keyof Kinds)[] = ["needs_you", "completed", "failed", "limits"];
export const ALL_KINDS: Kinds = { needs_you: true, completed: true, failed: true, limits: true };

export type SubscriptionJson = PushSubscriptionInput;
export type PushInfo = Extract<Result, { type: "push_info" }>;
export type PushTested = Extract<Result, { type: "push_tested" }>;

export const pushInfo = (): RequestBody => ({ type: "push_info" });
export const pushSubscribe = ({ endpoint, keys }: SubscriptionJson): RequestBody => ({ type: "push_subscribe", subscription: { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } } });
export const pushUnsubscribe = (endpoint?: string): RequestBody => ({ type: "push_unsubscribe", ...(endpoint ? { endpoint } : {}) });
export const pushKinds = (kinds: Partial<Kinds>): RequestBody => ({ type: "push_kinds", kinds });
export const pushTest = (): RequestBody => ({ type: "push_test" });

export type Payload = PushPayload;
export type PushKind = PushPayload["kind"];

const KINDS = new Set<string>(["needs_you", "completed", "failed", "limit", "switched", "test"]);

/** The decrypted push body, if it is one this page knows. */
export function parsePayload(text: string | undefined): Payload | undefined {
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(text ?? "");
  } catch {
    return undefined;
  }
  if (!m || typeof m !== "object" || m.v !== 1 || typeof m.kind !== "string" || !KINDS.has(m.kind)) return undefined;
  if (typeof m.core !== "string" || !SHORT.test(m.core) || typeof m.tag !== "string") return undefined;
  if (m.session !== undefined && (typeof m.session !== "string" || !SESSION.test(m.session))) return undefined;
  return { v: 1, kind: m.kind as PushKind, core: m.core, tag: m.tag, title: typeof m.title === "string" && m.title ? m.title : "a session", ...(typeof m.session === "string" ? { session: m.session } : {}) };
}

const BODY: Record<PushKind, (title: string) => string> = {
  needs_you: (t) => `${t} needs you`,
  completed: (t) => `${t} is done`,
  failed: (t) => `${t} failed`,
  limit: (t) => `${t} hit an account limit`,
  switched: (t) => `${t} moved to another account at its limit`,
  test: () => "a test notification, as you asked",
};

export type Shown = { title: string; body: string; tag?: string; data: { core?: string; session?: string } };

/** What a notification says. `name` is what this device calls the core, if it knows. */
export function notificationFor(payload: Payload | undefined, name?: string): Shown {
  if (!payload) return { title: "wisp", body: "wisp has something for you", data: {} };
  return { title: `wisp on ${name ?? payload.core}`, body: BODY[payload.kind](payload.title), tag: payload.tag, data: { core: payload.core, ...(payload.session ? { session: payload.session } : {}) } };
}

const SHORT = /^[0-9a-f]{8}$/;
const SESSION = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Where a link, a tap or a worker's message says to go, checked: a core by exactly its 8 hex
 * short key, and a session id of plain characters, 64 at most. Anything else is dropped.
 */
export function openTarget(core: unknown, session?: unknown): { core: string; session?: string } | undefined {
  if (typeof core !== "string" || !SHORT.test(core)) return undefined;
  return typeof session === "string" && SESSION.test(session) ? { core, session } : { core };
}

/** The tag the core gives pushes about a session. */
export const sessionTag = (coreKey: string, session: string) => `wisp-${shortKey(coreKey)}-${session}`;
export const shortKey = (coreKey: string) => coreKey.slice(0, 8).toLowerCase();
/** One worker registration per core, since each core signs with its own key: a scope of its own. */
export const scopeFor = (base: string, coreKey: string) => new URL(`push/${shortKey(coreKey)}/`, base).href;
export const keyOfScope = (scope: string) => /\/push\/([0-9a-f]{8})\/$/.exec(scope)?.[1];

export function fromBase64url(text: string): Uint8Array {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));
}
