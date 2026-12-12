import { KeyMismatch } from "../client/channel.ts";
import type { KnownCore } from "../client/cores.ts";
import { connectOver, CoreError, Unpaired, type Connection, type Dial } from "../client/lines.ts";
import type { RequestBody, SessionId } from "../protocol.ts";
import { dialFailure, knownFailure, retryAfter } from "../client/failures.ts";
import { applySession, applyUpdate, notice, viewOf, type WebState } from "./state.ts";

export type LinkDeps = {
  dial(core: KnownCore): Dial;
  changed(): void;
  /** Seconds to wait before each retry, the last repeated. */
  delays?: number[];
  /** How long a check after coming back from the background may take before the channel counts as dead. */
  probeMs?: number;
  /** Called each time the attached core is connected and its sessions are listed. */
  connected?(core: KnownCore): void;
};

export type Link = ReturnType<typeof startLink>;

const DELAYS = [1, 2, 4, 8, 15];

/**
 * Keeps one core attached: dials, re-attaches the open session after the last event seen, and
 * retries with backoff. `wake` is for the page coming back: retry now, or check the channel lives.
 */
export function startLink(state: WebState, deps: LinkDeps) {
  let conn: Connection | undefined;
  let generation = 0;
  let wakeUp: (() => void) | undefined;
  let abandon: (() => void) | undefined;
  const delays = deps.delays ?? DELAYS;

  async function attach(c: Connection, session: SessionId) {
    const view = viewOf(state, session);
    try {
      await c.request({ type: "attach", session, from: view.lastSeq + 1 });
    } catch (error) {
      if (c === conn && !(error instanceof CoreError && error.code === "cancelled")) notice(state, `could not open the session: ${(error as Error).message}`, "error");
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
        else if (p.type === "error") notice(state, p.message, "warn");
        deps.changed();
      }
    })();
    const { sessions } = await c.request({ type: "list_sessions" });
    state.sessions = sessions;
    if (state.open) await attach(c, state.open);
    deps.changed();
    const core = state.cores.find((k) => k.name === state.core);
    if (core) deps.connected?.(core);
    await Promise.race([Promise.all([updates, pushes, c.closed]), new Promise<void>((r) => (abandon = r))]);
    abandon = undefined;
  }

  async function run(core: KnownCore, mine: number) {
    for (let attempt = 0; mine === generation; attempt++) {
      state.conn = { state: "connecting" };
      deps.changed();
      try {
        const c = await connectOver(deps.dial(core), "wisp web");
        if (mine !== generation) return c.close();
        attempt = 0;
        await connected(c);
        c.close();
        const why = await Promise.race([c.closed, undefined]);
        if (mine !== generation) return;
        conn = undefined;
        state.conn = { state: "lost", reason: knownFailure(why)?.text ?? "the connection dropped", retryAt: Date.now() };
        deps.changed();
        continue;
      } catch (error) {
        if (mine !== generation) return;
        if (error instanceof KeyMismatch || error instanceof Unpaired) {
          state.conn = { state: "refused", reason: error instanceof Unpaired ? `${core.name} no longer knows this device. Forget it and pair again.` : error.message };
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
        await new Promise<void>((r) => {
          const timer = setTimeout(r, wait);
          wakeUp = () => (clearTimeout(timer), r());
        });
        wakeUp = undefined;
      }
    }
  }

  return {
    /** Attaches the named core, closing any other. */
    attachCore(name: string) {
      const core = state.cores.find((c) => c.name === name);
      if (!core) return;
      this.detachCore();
      state.core = name;
      const mine = ++generation;
      void run(core, mine);
    },
    detachCore() {
      generation++;
      conn?.close();
      conn = undefined;
      abandon?.();
      wakeUp?.();
      state.core = undefined;
      state.conn = { state: "off" };
      state.sessions = [];
      state.open = undefined;
      state.views.clear();
    },
    /** The page is visible again or the network changed: retry at once, or check the channel. */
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
    /** A request to the attached core. A refusal becomes a notice and `undefined`. */
    async request<T extends RequestBody>(body: T) {
      const c = conn;
      if (!c) {
        notice(state, "not connected: it will be sent when you try again", "warn");
        deps.changed();
        return undefined;
      }
      try {
        return await c.request(body);
      } catch (error) {
        notice(state, (error as Error).message, "error");
        deps.changed();
        return undefined;
      }
    },
    connected: () => conn !== undefined,
    /** A request to the attached core that rejects on a refusal, for callers that say it their own way. */
    ask: (body: object): Promise<unknown> => (conn ? conn.request(body as RequestBody) : Promise.reject(new Error("not connected"))),
  };
}
