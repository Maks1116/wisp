// The same on every platform: the platform layers only draw it and report clicks by row id.
import type { RequestBody, SessionId, SessionInfo, WorkerInfo } from "../protocol.ts";

export const LISTEN_DEFAULT = "0.0.0.0:7420";

export type TrayState = {
  sessions: SessionInfo[];
  workers: WorkerInfo[];
  remote?: { listen?: string; listening: boolean };
  /** Where the web page is served for this core, when it is. */
  web?: string;
  /** The listen address to go back to when remote access is turned on again. */
  lastListen?: string;
};

export type Row = {
  id: string;
  label: string;
  enabled?: boolean;
  toggle?: boolean;
  separator?: boolean;
  children?: Row[];
};

export type TrayAction =
  { kind: "open"; session?: SessionId } | { kind: "url"; url: string } | { kind: "request"; request: RequestBody };

const waiting = (s: SessionInfo) => !s.archived && s.agents.some((a) => a.waiting);
const shown = (s: SessionInfo) =>
  (s.title || s.cwd.split(/[\\/]/).filter(Boolean).at(-1) || s.cwd).replace(/\s+/g, " ").slice(0, 60);

/** Whether the icon asks for a person: a session waits on one. */
export const needsYou = (state: TrayState) => state.sessions.some(waiting);

export function tooltip(state: TrayState): string {
  const live = state.sessions.filter((s) => !s.archived).length;
  const need = state.sessions.filter(waiting).length;
  const sessions = `wisp: ${live} session${live === 1 ? "" : "s"}`;
  if (!need) return sessions;
  return `${sessions}, ${need} need${need === 1 ? "s" : ""} you`;
}

export function menu(state: TrayState): Row[] {
  const asking = state.sessions
    .filter(waiting)
    .map((s): Row => ({ id: `session:${s.id}`, label: `${shown(s)} needs you` }));
  const on = state.remote?.listen !== undefined;
  const workers = state.workers.map((w) => w.name);
  const rows: Row[] = [...asking];
  if (asking.length) rows.push({ id: "sep1", label: "", separator: true });
  rows.push({ id: "open", label: "Open wisp" });
  if (state.web) rows.push({ id: "browser", label: "Open in browser" });
  if (state.remote) {
    const label = on && !state.remote.listening ? "Remote access (not listening)" : "Remote access";
    rows.push({ id: "remote", label, toggle: on });
  }
  return [
    ...rows,
    { id: "workers", label: workers.length ? `Computers: ${workers.join(", ")}` : "No other computer", enabled: false },
    { id: "sep2", label: "", separator: true },
    { id: "quit", label: "Quit wisp", children: [{ id: "quit-confirm", label: "Stop wisp and end every session" }] },
  ];
}

/** What a click on row `id` does, or undefined for a row that does nothing. */
export function act(state: TrayState, id: string): TrayAction | undefined {
  if (id.startsWith("session:")) return { kind: "open", session: id.slice(8) };
  if (id === "open") return { kind: "open" };
  if (id === "browser" && state.web) return { kind: "url", url: state.web };
  if (id === "remote" && state.remote) {
    const edit =
      state.remote.listen !== undefined
        ? { table: "remote", key: "listen", unset: true as const }
        : { table: "remote", key: "listen", value: state.lastListen ?? LISTEN_DEFAULT };
    return { kind: "request", request: { type: "set_config", edit } as RequestBody };
  }
  if (id === "quit-confirm") return { kind: "request", request: { type: "shutdown" } };
  return undefined;
}

/** The page for a relay's `wss://` address: the relay serves the web client at its root. */
export const relayPage = (url: string) => url.replace(/^ws(s?):\/\/([^/]+).*$/, "http$1://$2/");
