import { keyOfScope, notificationFor, parsePayload } from "./push-shapes.ts";

type Note = { tag: string; data?: unknown; close(): void };
type WindowClient = { url: string; visibilityState: string; focused?: boolean; focus(): Promise<unknown>; postMessage(message: unknown): void };
type Sub = { options?: { applicationServerKey?: ArrayBuffer | null } };
type Waitable = { waitUntil(p: Promise<unknown>): void };

/** As much of a service worker's global as this one uses, so a test can stand in for it. */
export type WorkerSelf = {
  location: { href: string };
  registration: {
    scope: string;
    showNotification(title: string, options: { body: string; tag?: string; data: unknown; icon: string }): Promise<void>;
    getNotifications(filter?: { tag?: string }): Promise<Note[]>;
    pushManager: { subscribe(options: { userVisibleOnly: true; applicationServerKey: ArrayBuffer }): Promise<unknown> };
  };
  clients: { matchAll(options: { type: "window"; includeUncontrolled: true }): Promise<WindowClient[]>; openWindow(url: string): Promise<unknown>; claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: string, listener: (event: never) => void): void;
};

export type OpenMessage = { type: "wisp-open"; core: string; session?: string };

/**
 * The service worker: shows each push and opens the page on a tap. It caches nothing and takes no
 * fetches. `nameOf` finds what this device calls a core from its short key, if it can.
 */
export function serveWorker(self: WorkerSelf, nameOf: (short: string) => Promise<string | undefined>) {
  const at = (path: string) => new URL(path, self.location.href).href;
  const windows = () => self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const onSession = (c: WindowClient, core: string, session: string) => {
    const q = new URL(c.url).searchParams;
    return c.visibilityState === "visible" && q.get("core") === core && q.get("session") === session;
  };

  async function shown(text: string | undefined) {
    const payload = parsePayload(text);
    const name = payload ? await nameOf(payload.core).catch(() => undefined) : undefined;
    const n = notificationFor(payload, name);
    await self.registration.showNotification(n.title, { body: n.body, ...(n.tag ? { tag: n.tag } : {}), data: n.data, icon: at("icon-192.png") });
    if (!payload?.session || !n.tag) return;
    if (!(await windows()).some((c) => onSession(c, payload.core, payload.session!))) return;
    for (const note of await self.registration.getNotifications({ tag: n.tag })) note.close();
  }

  async function open(data: { core?: string; session?: string } | undefined) {
    const core = data?.core ?? keyOfScope(self.registration.scope);
    const all = await windows();
    const page = all.find((c) => c.focused) ?? all.find((c) => c.visibilityState === "visible") ?? all[0];
    if (page && core) {
      page.postMessage({ type: "wisp-open", core, ...(data?.session ? { session: data.session } : {}) } satisfies OpenMessage);
      return void (await page.focus().catch(() => undefined));
    }
    const q = new URLSearchParams(core ? { core, ...(data?.session ? { session: data.session } : {}) } : {});
    const query = q.toString();
    await self.clients.openWindow(at(`./${query ? `?${query}` : ""}`));
  }

  async function renewed(event: { oldSubscription?: Sub | null; newSubscription?: unknown }) {
    const key = event.oldSubscription?.options?.applicationServerKey;
    if (!event.newSubscription && key) await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }).catch(() => undefined);
    for (const c of await windows()) c.postMessage({ type: "wisp-resubscribed" });
  }

  self.addEventListener("install", (e: Waitable) => e.waitUntil(self.skipWaiting()));
  self.addEventListener("activate", (e: Waitable) => e.waitUntil(self.clients.claim()));
  self.addEventListener("push", (e: Waitable & { data?: { text(): string } | null }) => e.waitUntil(shown(e.data?.text())));
  self.addEventListener("notificationclick", (e: Waitable & { notification: { data?: { core?: string; session?: string }; close(): void } }) => {
    e.notification.close();
    e.waitUntil(open(e.notification.data));
  });
  self.addEventListener("pushsubscriptionchange", (e: Waitable & { oldSubscription?: Sub | null; newSubscription?: unknown }) => e.waitUntil(renewed(e)));
}
