import type { Connection } from "../client/connection.ts";
import type { SessionId } from "../protocol.ts";
import { pngSize } from "./kitty.ts";
import { applySession, applyUpdate, notice, viewOf, type Effect, type State } from "./state.ts";

export type LinkOptions = {
  connect(): Promise<Connection>;
  /** The session to open first; otherwise the newest in the current folder. */
  session?: SessionId;
  changed(): void;
};

/** Keeps the state in step with the core: attaches, reconnects with backoff, and runs effects. */
export function startLink(state: State, opts: LinkOptions) {
  let conn: Connection | undefined;
  let stopped = false;
  let first = true;
  const attached = new Set<SessionId>();

  async function attach(session: SessionId) {
    if (!conn || attached.has(session)) return;
    attached.add(session);
    const view = viewOf(state, session);
    try {
      await conn.request({ type: "attach", session, from: view.lastSeq + 1 });
    } catch (error) {
      attached.delete(session);
      notice(state, `could not open the session: ${(error as Error).message}`, "error");
    }
    opts.changed();
  }

  async function connected(c: Connection) {
    conn = c;
    attached.clear();
    state.connection = { state: "connected" };
    state.me = c.welcome.user;
    state.limits = { ...c.limits };
    const reader = read(c);
    const pushes = follow(c);
    const { sessions } = await c.request({ type: "list_sessions" });
    if (first) {
      first = false;
      const here = sessions.filter((s) => s.cwd === state.cwd).sort((a, b) => b.updatedAt - a.updatedAt)[0];
      state.open = opts.session ?? here?.id;
    }
    state.sessions = sessions;
    const wanted = new Set([...state.views.keys(), ...(state.open ? [state.open] : [])]);
    await Promise.all([...wanted].map(attach));
    opts.changed();
    await Promise.all([reader, pushes]);
  }

  async function follow(c: Connection) {
    for await (const push of c.status) {
      if (push.type === "session") applySession(state, push.session);
      else state.limits = { ...state.limits, [push.backend]: push.windows };
      opts.changed();
    }
  }

  async function read(c: Connection) {
    for await (const update of c.updates) {
      applyUpdate(state, update.session, update);
      if (update.type === "event" && update.event.type === "tool_result")
        for (const image of update.event.images ?? []) if (!state.graphics.sizes.has(image.path) && image.mime === "image/png") {
          const size = pngSize(image.path);
          if (size) state.graphics.sizes.set(image.path, size);
        }
      opts.changed();
    }
  }

  async function loop() {
    for (let attempt = 0; !stopped; attempt++) {
      try {
        const c = await opts.connect();
        attempt = 0;
        await connected(c);
        await c.closed;
      } catch {}
      conn = undefined;
      if (stopped) return;
      const wait = Math.min(5000, 250 * 2 ** Math.min(attempt, 5));
      state.connection = { state: "lost", retryAt: Date.now() + wait };
      opts.changed();
      await Bun.sleep(wait);
    }
  }

  async function run(effect: Effect) {
    const c = conn;
    if (!c) return notice(state, "not connected to the core", "warn");
    try {
      switch (effect.kind) {
        case "prompt": {
          let session = effect.session;
          if (session === undefined) {
            const title = effect.text.trim().split("\n")[0]!.slice(0, 80);
            const created = (await c.request({ type: "create_session", cwd: effect.cwd, title })).session;
            applySession(state, created);
            session = created.id;
            if (state.open === undefined) state.open = session;
            await attach(session);
          }
          await c.request({ type: "prompt", session, text: effect.text });
          return;
        }
        case "cancel":
          await c.request({ type: "cancel", session: effect.session });
          return;
        case "answer":
          await c.request({ type: "answer", session: effect.session, ask: effect.ask, choice: effect.choice });
          return;
        case "open":
          await attach(effect.session);
          return;
      }
    } catch (error) {
      if (effect.kind === "prompt" && !state.editor.text) state.editor = { text: effect.text, cursor: effect.text.length };
      notice(state, (error as Error).message, "error", 6000);
    } finally {
      opts.changed();
    }
  }

  const done = loop();
  return {
    run,
    done,
    stop() {
      stopped = true;
      conn?.close();
    },
  };
}
