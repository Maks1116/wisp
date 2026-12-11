import type { Action } from "./defaults.ts";
import * as ed from "./editor.ts";
import { chord, type Key } from "./keys.ts";
import { notice, titleOf, type Effect, type State } from "./state.ts";
import { geometry } from "./views/frame.ts";

/** Opens the title of a session for editing in its sidebar row, showing the sidebar if hidden. */
export function startRename(state: State, session: string) {
  const info = state.sessions.find((s) => s.id === session);
  if (!info) return;
  state.sidebar = true;
  if (!geometry(state).sidebar) return notice(state, "the window is too narrow for the sidebar, where a title is edited", "warn");
  const title = titleOf(state, info);
  state.renaming = { session, editor: { text: title, cursor: title.length } };
}

export const EDITS: Partial<Record<Action, (e: ed.Editor) => ed.Editor>> = {
  left: ed.left,
  right: ed.right,
  wordLeft: ed.wordLeft,
  wordRight: ed.wordRight,
  lineStart: ed.lineStart,
  lineEnd: ed.lineEnd,
  backspace: ed.backspace,
  deleteChar: ed.del,
  deleteWordBack: ed.deleteWordBack,
  deleteToStart: ed.deleteToStart,
  deleteToEnd: ed.deleteToEnd,
};

/** An editing key applied to a one-line editor, or typed text inserted. Undefined for any other key. */
export function editLine(editor: ed.Editor, key: Key, actions: Action[]): ed.Editor | undefined {
  const edit = actions.map((a) => EDITS[a]).find(Boolean);
  if (edit) return edit(editor);
  if (key.text && !key.ctrl && !key.alt && !key.super) return ed.insert(editor, key.text);
  return undefined;
}

/** Keys while a title is edited: the send key saves, the cancel key drops it, editing keys edit. */
export function renameKey(state: State, key: Key): Effect[] {
  const renaming = state.renaming!;
  const actions = state.settings.bindings.get(chord(key)) ?? [];
  if (actions.includes("send")) {
    state.renaming = undefined;
    const title = renaming.editor.text.replace(/\s+/g, " ").trim();
    const info = state.sessions.find((s) => s.id === renaming.session);
    return title && info && title !== titleOf(state, info) ? [{ kind: "rename", session: renaming.session, title }] : [];
  }
  if (actions.includes("cancel")) {
    state.renaming = undefined;
    return [];
  }
  const edit = actions.map((a) => EDITS[a]).find(Boolean);
  if (edit) renaming.editor = edit(renaming.editor);
  else if (key.text && !key.ctrl && !key.alt && !key.super) renaming.editor = ed.insert(renaming.editor, key.text);
  return [];
}
