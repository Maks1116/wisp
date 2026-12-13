import type { SessionId } from "../protocol.ts";
import type { Key } from "./keys.ts";
import { type Effect, notice, ordered, type State, titleOf } from "./state.ts";

/** Asks in the session's sidebar row (or as a notice with no sidebar) before deleting it. */
export function askDelete(state: State, session: SessionId, sidebar: boolean) {
  state.deleting = session;
  if (!sidebar) {
    const info = state.sessions.find((s) => s.id === session);
    const title = (info && titleOf(state, info)) || "this session";
    notice(state, `delete ${title}? y/n`, "warn", 30_000);
  }
}

/** While a delete waits for its answer: `y` deletes, any other key keeps the session. */
export function deleteKey(state: State, key: Key): Effect[] {
  const session = state.deleting!;
  state.deleting = undefined;
  if (state.notice?.text.endsWith("? y/n")) state.notice = undefined;
  return (key.text ?? key.name) === "y" && !key.ctrl && !key.alt ? [{ kind: "delete", session }] : [];
}

/** Archived sessions shown or hidden. Shown, they are asked for, since the listing leaves them out. */
export function toggleArchived(state: State, effects: Effect[]) {
  state.showArchived = !state.showArchived;
  if (state.showArchived) effects.push({ kind: "listSessions", archived: true });
}

/** A session the core deleted: gone from the lists. If it was open, the next in its folder opens. */
export function removeSession(state: State, id: SessionId) {
  const group = ordered(state).find((g) => g.sessions.some((s) => s.id === id))?.sessions ?? [];
  const at = group.findIndex((s) => s.id === id);
  const next = group[at + 1] ?? group[at - 1];
  state.sessions = state.sessions.filter((s) => s.id !== id);
  state.views.delete(id);
  state.choices.delete(id);
  if (state.deleting === id) state.deleting = undefined;
  if (state.open === id) state.open = next?.id;
}
