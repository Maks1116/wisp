import type { Connection } from "../client/connection.ts";
import type { CoreInfo, CoreMessage } from "../protocol.ts";
import { act, relayPage, type TrayAction, type TrayState } from "./model.ts";

export type TrayView = { update(state: TrayState): void; stop(): void };

/** How the tray's actions reach the world: the terminal and browser are started by the caller. */
export type Runner = { open(session?: string): void; url(url: string): void; said(line: string): void };

/** The local page `wisp web` serves, when it answers. */
const LOCAL_WEB = "http://127.0.0.1:7430/";

/**
 * Keeps the tray's state in step with the core over `conn` and draws it on `view` at each change.
 * `click` runs a row: opening is the runner's, the rest are requests to the core.
 */
export function trayLink(conn: Connection, view: TrayView, run: Runner, probe: (url: string) => Promise<boolean> = localWeb) {
  const state: TrayState = { sessions: [], workers: [] };
  const draw = () => view.update(state);
  const info = async (i: CoreInfo) => {
    state.workers = i.workers ?? [];
    state.remote = i.remote ? { listening: i.remote.listening, ...(i.remote.listen ? { listen: i.remote.listen } : {}) } : undefined;
    if (i.remote?.listen) state.lastListen = i.remote.listen;
    state.web = i.remote?.relay ? relayPage(i.remote.relay.url) : (await probe(LOCAL_WEB)) ? LOCAL_WEB : undefined;
    draw();
  };
  const ready = (async () => {
    state.sessions = (await conn.request({ type: "list_sessions" })).sessions;
    await info(await conn.request({ type: "core_info" }));
  })();
  void (async () => {
    for await (const pushed of conn.status) {
      const p = pushed as CoreMessage;
      if (p.type === "session") state.sessions = [...state.sessions.filter((s) => s.id !== p.session.id), p.session];
      else if (p.type === "session_deleted") state.sessions = state.sessions.filter((s) => s.id !== p.session);
      else if (p.type === "core_info") await info(p);
      else if (p.type === "worker_joined") state.workers = [...state.workers.filter((w) => w.name !== p.name), { name: p.name, os: p.os, root: p.root, device: p.device }];
      else if (p.type === "worker_left") state.workers = state.workers.filter((w) => w.name !== p.name);
      else continue;
      draw();
    }
  })();

  async function perform(action: TrayAction) {
    if (action.kind === "open") return run.open(action.session);
    if (action.kind === "url") return run.url(action.url);
    try {
      await conn.request(action.request);
    } catch (error) {
      run.said(`wisp tray: ${(error as Error).message}`);
    }
  }

  return {
    state,
    ready,
    click: (id: string) => {
      const action = act(state, id);
      return action ? perform(action) : Promise.resolve();
    },
  };
}

async function localWeb(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(500) })).ok;
  } catch {
    return false;
  }
}
