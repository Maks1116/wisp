import { OWN_FORBIDDEN, replyText } from "../client/reach.ts";
import { workerPushed } from "./where-to.ts";
import { workersNow } from "../client/workers.ts";
import { KeyMismatch } from "../client/channel.ts";
import type { KnownCore } from "../client/cores.ts";
import { connectOver, CoreError, Unpaired, type Connection, type Dial } from "../client/lines.ts";
import type { IntroducedCore, RequestBody, SessionId } from "../protocol.ts";
import { dialFailure, knownFailure, retryAfter } from "../client/failures.ts";
import { ownCore, scoped } from "./cores.ts";
import { applySession, applyUpdate, notice, viewOf, type WebState } from "./state.ts";

export type LinkDeps = {
  dial(core: KnownCore): Dial;
  changed(): void;
  /** Seconds to wait before each retry, the last repeated. */
  delays?: number[];
  /** How long a check after coming back from the background may take before the channel counts as dead. */
  probeMs?: number;
  /** Called each time a core is connected and its sessions are listed. */
  connected?(core: KnownCore): void;
  /** An introduction came through the core `via`. */
  introduced?(via: string, by: string, cores: IntroducedCore[]): void;
};

export type Link = ReturnType<typeof startLink>;
type CoreLink = ReturnType<typeof coreLink>;

const DELAYS = [1, 2, 4, 8, 15];
/** How long a computer that removed this device is left before it is dialled again. */
export const REMOVED_MS = 60_000;

/**
 * Keeps every paired core connected, each on its own, and shows one: `attachCore` picks which.
 * What the page asks goes to the core shown. A core that cannot be reached holds up no other.
 */
export function startLink(state: WebState, deps: LinkDeps) {
  const links = new Map<string, CoreLink>();
  const shown = () => (state.core === undefined ? undefined : links.get(state.core));

  function ensure(name: string) {
    const core = state.cores.find((c) => c.name === name);
    if (!core || links.has(name)) return;
    links.set(name, coreLink(scoped(state, name), core, deps));
  }

  return {
    /** Shows the named core, connecting it if it is not yet. The others stay connected. */
    attachCore(name: string) {
      if (!state.cores.some((c) => c.name === name)) return;
      state.core = name;
      ensure(name);
      deps.changed();
    },
    /** Connects every paired core not connected yet. */
    connectAll() {
      for (const core of state.cores) ensure(core.name);
    },
    /** Stops a core, the one shown by default, and drops what it held, as forgetting it does. */
    detachCore(name = state.core) {
      if (name === undefined) return;
      links.get(name)?.stop();
      links.delete(name);
      state.slots.delete(name);
      if (state.core === name) state.core = undefined;
    },
    stop() {
      for (const name of [...links.keys()]) this.detachCore(name);
    },
    /** The page is visible again or the network changed: retry at once, or check each channel. */
    async wake() {
      await Promise.all([...links.values()].map((l) => l.wake()));
    },
    /** Opens a session of the core shown, or of the core named, which is then shown. */
    async open(session: SessionId, name = state.core) {
      if (name !== undefined && name !== state.core) this.attachCore(name);
      await shown()?.open(session);
    },
    /** A request to the core shown, or to the core named. A refusal becomes a notice and `undefined`. */
    async request<T extends RequestBody>(body: T, name = state.core) {
      const l = name === undefined ? undefined : links.get(name);
      if (l) return l.request(body);
      notice(state, "not connected", "warn");
      deps.changed();
      return undefined;
    },
    connected: (name = state.core) => !!(name !== undefined && links.get(name)?.connected()),
    /** A request that rejects on a refusal, for callers that say it their own way. To the core shown unless named. */
    ask: (body: object, name = state.core): Promise<unknown> => links.get(name ?? "")?.ask(body) ?? Promise.reject(new Error("not connected")),
  };
}

/** One core: dials, re-attaches its open session after the last event seen, and retries with backoff. */
function coreLink(state: WebState, core: KnownCore, deps: LinkDeps) {
  let conn: Connection | undefined;
  let stopped = false;
  let wakeUp: (() => void) | undefined;
  let abandon: (() => void) | undefined;
  const delays = deps.delays ?? DELAYS;

  async function attach(c: Connection, session: SessionId) {
    const view = viewOf(state, session);
    try {
      await c.request({ type: "attach", session, from: view.lastSeq + 1 });
    } catch (error) {
      if (c === conn && !(error instanceof CoreError && error.code === "cancelled")) notice(state, ownCore(state) && (error as CoreError).code === "forbidden" ? OWN_FORBIDDEN : `could not open the session: ${(error as Error).message}`, "error");
    }
  }

  async function connected(c: Connection) {
    conn = c;
    state.conn = { state: "connected" };
    state.welcome = c.welcome;
    state.profiles = c.welcome.profiles ?? [];
    const updates = (async () => {
      for await (const u of c.updates) {
        applyUpdate(state, u);
        deps.changed();
      }
    })();
    const pushes = (async () => {
      for await (const p of c.status) {
        if (p.type === "session") applySession(state, p.session);
        else if (p.type === "session_deleted") state.sessions = state.sessions.filter((s) => s.id !== p.session);
        else if (p.type === "profiles") state.profiles = p.profiles;
        else if (p.type === "worker_joined" || p.type === "worker_left" || p.type === "worker_replaced") workerPushed(state, p);
        else if (p.type === "core_info") state.workers = workersNow(state.workers, p.workers);
        else if (p.type === "error") notice(state, p.message, "warn");
        else if (p.type === "introduced") deps.introduced?.(core.name, p.by, p.cores);
        deps.changed();
      }
    })();
    void c.request({ type: "core_info" }).then((info) => (c === conn ? ((state.workers = workersNow(state.workers, info.workers)), deps.changed()) : undefined), () => {});
    // Abandoning works from the start: a channel gone silent before the list came would hang here.
    const abandoned = new Promise<void>((r) => (abandon = r));
    const setup = (async () => {
      const { sessions } = await c.request({ type: "list_sessions" });
      state.sessions = sessions;
      if (state.open) await attach(c, state.open);
      deps.changed();
      deps.connected?.(core);
    })();
    setup.catch(() => {});
    await Promise.race([setup.then(() => Promise.race([Promise.all([updates, pushes, c.closed]), abandoned])), abandoned]);
    abandon = undefined;
  }

  async function run() {
    for (let attempt = 0; !stopped; attempt++) {
      state.conn = { state: "connecting" };
      deps.changed();
      try {
        const c = await connectOver(deps.dial(core), "wisp web");
        if (stopped) return c.close();
        attempt = 0;
        await connected(c);
        c.close();
        const why = await Promise.race([c.closed, undefined]);
        if (stopped) return;
        conn = undefined;
        const dropped = knownFailure(why);
        const wait = dropped ? retryAfter(dropped, delays[0]! * 1000) : delays[0]! * 1000;
        state.conn = { state: "lost", reason: dropped?.text ?? "the connection dropped", retryAt: Date.now() + wait };
        deps.changed();
        await pause(wait);
        continue;
      } catch (error) {
        if (stopped) return;
        if (error instanceof Unpaired) {
          state.conn = { state: "removed", reason: `${core.name} removed this device`, retryAt: Date.now() + REMOVED_MS };
          deps.changed();
          await pause(REMOVED_MS);
          continue;
        }
        if (error instanceof KeyMismatch) {
          state.conn = { state: "refused", reason: error.message };
          return deps.changed();
        }
        const failed = dialFailure((error as Error).message);
        if (failed.retry === "never") {
          state.conn = { state: "refused", reason: `${core.name}: ${failed.text}` };
          return deps.changed();
        }
        const wait = retryAfter(failed, delays[Math.min(attempt, delays.length - 1)]! * 1000);
        state.conn = { state: "lost", reason: failed.text, retryAt: Date.now() + wait };
        deps.changed();
        await pause(wait);
      }
    }
  }

  /** Waits before the next dial. Waking the page dials at once. */
  async function pause(ms: number) {
    await new Promise<void>((r) => {
      const timer = setTimeout(r, ms);
      wakeUp = () => (clearTimeout(timer), r());
    });
    wakeUp = undefined;
  }

  void run();
  return {
    stop() {
      stopped = true;
      conn?.close();
      conn = undefined;
      abandon?.();
      wakeUp?.();
    },
    async wake() {
      if (wakeUp) return wakeUp();
      const c = conn;
      if (!c) return;
      const probe = c.request({ type: "core_info" }).then(() => true, () => false);
      const alive = await Promise.race([probe, new Promise<boolean>((r) => setTimeout(() => r(false), deps.probeMs ?? 4000))]);
      if (!alive && c === conn) {
        conn = undefined;
        c.close();
        abandon?.();
      }
    },
    async open(session: SessionId) {
      const before = state.open;
      state.open = session;
      state.screen = "session";
      state.options = undefined;
      deps.changed();
      const c = conn;
      if (!c) return;
      if (before && before !== session) void c.request({ type: "detach", session: before }).catch(() => {});
      await attach(c, session);
      deps.changed();
    },
    async request<T extends RequestBody>(body: T) {
      const c = conn;
      if (!c) {
        notice(state, "not connected", "warn");
        deps.changed();
        return undefined;
      }
      try {
        return await c.request(body);
      } catch (error) {
        notice(state, replyText(ownCore(state), error), "error");
        deps.changed();
        return undefined;
      }
    },
    connected: () => conn !== undefined,
    ask: (body: object): Promise<unknown> => (conn ? conn.request(body as RequestBody) : Promise.reject(new Error("not connected"))),
  };
}
