// The owner's note to guests. A guest reads it in one line and opens the rest with /note. At the
// computer that runs Claude, /note and the devices screen write it in the prompt box.
import type { Connection } from "../client/connection.ts";
import type { GuestNote } from "../protocol.ts";
import { nameOf } from "./cores.ts";
import { openDevices } from "./devices.ts";
import * as ed from "./editor.ts";
import type { Line } from "./grid.ts";
import { wrap } from "./inline.ts";
import { chord, type Key } from "./keys.ts";
import { isOwn } from "./reach.ts";
import { type Effect, notice, type State } from "./state.ts";
import { truncate, width } from "./text.ts";

export type NoteEffect = Extract<Effect, { kind: "note" }>;

const firstLine = (text: string) => text.split("\n")[0] ?? "";
const hasMore = (note: GuestNote) => note.text.includes("\n");
const unread = (state: State) => !!state.note && state.note.version !== state.noteRead;

/**
 * A guest's note from the welcome or a push. A note not seen before is said in one line: in a
 * notice over an open session, else by the empty pane's top line.
 */
export function noteArrived(state: State, note: GuestNote | undefined) {
  const before = state.note?.version;
  state.note = note;
  if (note && note.version !== before && state.open !== undefined) sayNote(state);
}

function sayNote(state: State) {
  const note = state.note!;
  const read = hasMore(note) ? `${state.settings.keys.note[0] ?? ""} - read` : undefined;
  notice(state, `note from ${nameOf(state, state.at)}   ${firstLine(note.text)}`, "accent2", 12_000, read);
}

/** The note's line for the top of a new session, cut to `room` cells. */
export function noteHead(state: State, room: number): Line | undefined {
  const note = state.note;
  if (!note || !isOwn(state)) return undefined;
  const { glyphs, keys } = state.settings;
  const head = `note from ${nameOf(state, state.at)}   `;
  const read = hasMore(note) && unread(state) ? `   ${keys.note[0] ?? ""} - read` : "";
  const text = truncate(firstLine(note.text), Math.max(1, room - width(head) - width(read)), glyphs.ellipsis);
  return [
    { text: head, style: { fg: "accent2" } },
    { text, style: { fg: "text" } },
    { text: read, style: { fg: "textMute" } },
  ];
}

/** Whether `n` on an empty prompt opens the note: a guest's unread note of more than one line, in view. */
function readKey(state: State): boolean {
  const note = state.note;
  if (!note || !isOwn(state) || !unread(state) || !hasMore(note)) return false;
  if (state.editor.text || state.panel) return false;
  return state.open === undefined || !!state.notice?.text.startsWith("note from ");
}

/**
 * The note action: from a key, only where `readKey` allows. From /note, a guest reads the note and
 * the computer that runs Claude writes the note for every guest.
 */
export function noteAction(state: State, typed: boolean, effects: Effect[]): boolean {
  if (typed) {
    if (!readKey(state)) return false;
    openNote(state);
    return true;
  }
  if (state.local) startNoteEdit(state, effects);
  else if (state.note) openNote(state);
  else notice(state, "no note", "textDim");
  return true;
}

function openNote(state: State) {
  const note = state.note!;
  const room = Math.max(20, state.size.width - 6);
  const lines = note.text
    .split("\n")
    .flatMap((line) => (line ? wrap([{ text: line }], room) : [[]]))
    .map((spans) => spans.map((s) => s.text).join(""));
  state.panel = {
    kind: "note",
    title: `note from ${nameOf(state, state.at)}`,
    rows: lines.map((label, i) => ({ id: String(i), label })),
    selected: 0,
    top: 0,
    saved: state.editor,
  };
  state.editor = ed.emptyEditor();
  state.noteRead = note.version;
  if (state.notice?.text.startsWith("note from ")) state.notice = undefined;
}

/** Writes a note in the prompt box: every guest's without `device`. The prompt comes back after. */
export function startNoteEdit(state: State, effects: Effect[], device?: { id: string; name: string }) {
  state.noteEdit = { ...(device ? { device: device.id, name: device.name } : {}), saved: state.editor };
  state.devicesView = undefined;
  const text = device ? state.notes?.devices[device.id] : state.notes?.general;
  state.editor = { text: text ?? "", cursor: (text ?? "").length };
  if (!state.notes) effects.push({ kind: "note" });
}

/** Keys while a note is written. False leaves the key to the prompt's own editing. */
export function noteEditKey(state: State, key: Key, effects: Effect[]): boolean {
  const edit = state.noteEdit!;
  const actions = state.settings.bindings.get(chord(key)) ?? [];
  if (actions.includes("saveNote")) {
    effects.push({ kind: "note", text: state.editor.text, ...(edit.device ? { device: edit.device } : {}) });
  } else if (actions.includes("cancel")) {
    // escape leaves the note as it was
  } else if (actions.includes("send")) {
    state.editor = ed.insert(state.editor, "\n");
    return true;
  } else {
    return false;
  }
  state.editor = edit.saved;
  state.noteEdit = undefined;
  if (edit.device) openDevices(state, effects);
  return true;
}

/** The line over the prompt box while a note is written. */
export function noteEditHead(state: State): Line {
  const { keys } = state.settings;
  const name = state.noteEdit?.name;
  return [
    { text: name ? `Note for ${name}` : "Note for every guest", style: { fg: "accent2", bold: true } },
    { text: `   ${keys.saveNote[0] ?? ""} - save   ${keys.cancel[0] ?? ""} - cancel`, style: { fg: "textMute" } },
  ];
}

/** Saves a note, or only lists them, and keeps the list for the devices screen and the editor. */
export async function noteRequest(state: State, c: Connection, effect: NoteEffect) {
  try {
    if (effect.text !== undefined) {
      await c.request({ type: "set_note", text: effect.text, ...(effect.device ? { device: effect.device } : {}) });
      notice(state, effect.text.trim() ? "note saved" : "note removed", "textDim");
    }
    const listed = await c.request({ type: "list_notes" });
    const first = !state.notes;
    state.notes = listed;
    const edit = state.noteEdit;
    if (first && edit && !state.editor.text) {
      const text = (edit.device ? listed.devices[edit.device] : listed.general) ?? "";
      state.editor = { text, cursor: text.length };
    }
  } catch (error) {
    notice(state, (error as Error).message, "warn", 8000);
  }
}
