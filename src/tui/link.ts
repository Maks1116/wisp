import type { Connection } from "../client/connection.ts";
import type { SessionId } from "../protocol.ts";
import { ownBuild } from "./build.ts";
import { imageFile } from "./kitty.ts";
import { applySession, applyUpdate, notice, viewOf, type Effect, type State } from "./state.ts";

export type LinkOptions = {
  connect(): Promise<Connection>;
  /** The session to open first. Otherwise the newest in the current folder. */
  session?: SessionId;
  changed(): void;
};

/** Keeps the state in step with the core: attaches, reconnects with backoff, and runs effects. */
export function startLink(state: State, opts: LinkOptions) {
  let conn: Connection | undefined;
  let stopped = false;
  let first = true;
  const attached = new Set<SessionId>();
  let failure: State["notice"];
  let ready = Promise.withResolvers<void>();

  /** Results from a connection that has since been replaced are dropped: the new one re-attaches. */
  async function attach(session: SessionId) {
    const c = conn;
    if (!c || attached.has(session)) return;
    attached.add(session);
    const view = viewOf(state, session);
    try {
      await c.request({ type: "attach", session, from: view.lastSeq + 1 });
    } catch (error) {
      if (c !== conn) return;
      attached.delete(session);
      notice(state, `could not open the session: ${(error as Error).message}`, "error");
      failure = state.notice;
    }
    opts.changed();
  }

  async function connected(c: Connection) {
    conn = c;
    attached.clear();
    if (failure && state.notice === failure) state.notice = undefined;
    state.connection = { state: "connected" };
    state.me = c.welcome.user;
    const mine = ownBuild();
    state.staleCore = mine !== undefined && c.welcome.core !== mine;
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
    ready.resolve();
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
        for (const image of update.event.images ?? []) {
          const file = image.mime === "image/png" ? imageFile(image.path) : undefined;
          if (file) state.graphics.files.set(image, file);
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
      ready = Promise.withResolvers<void>();
      if (stopped) return;
      const wait = Math.min(5000, 250 * 2 ** Math.min(attempt, 5));
      state.connection = { state: "lost", retryAt: Date.now() + wait };
      opts.changed();
      await Bun.sleep(wait);
    }
  }

  /** Effects sent while the first connection is still being made wait for it. */
  async function run(effect: Effect) {
    if (!conn && state.connection.state === "connecting") await Promise.race([ready.promise, Bun.sleep(10_000)]);
    const c = conn;
    if (!c) {
      if (effect.kind === "prompt" && !state.editor.text) state.editor = { text: effect.text, cursor: effect.text.length };
      return notice(state, "not connected to the core", "warn");
    }
    try {
      switch (effect.kind) {
        case "prompt": {
          let session = effect.session;
          if (session === undefined) {
            const created = (await c.request({ type: "create_session", cwd: effect.cwd })).session;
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
        case "rename": {
          const info = state.sessions.find((s) => s.id === effect.session);
          if (info) applySession(state, { ...info, title: effect.title });
          await c.request({ type: "set_title", session: effect.session, title: effect.title });
          return;
        }
        case "copy":
        case "openFile":
        case "quit":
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
