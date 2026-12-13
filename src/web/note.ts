// A guest's note from the owner: one line that opens to the whole note, hidden by a tap until the
// note changes, and back with another tap.
import { ownCore, slotOf } from "./cores.ts";
import { type Child, h } from "./dom.ts";
import type { WebState } from "./state.ts";

/** The note line of the core `name` for a guest, or nothing. */
export function noteEl(state: WebState, name: string): Child {
  const slot = slotOf(state, name);
  const note = slot.note;
  if (!note || !ownCore(slot)) return false;
  if (state.notesHidden.includes(note.version)) {
    return h("button", { class: "quiet note-again", "data-note-show": note.version, text: `note from ${name}` });
  }
  const [first, ...rest] = note.text.split("\n");
  const head = `note from ${name}   ${first}`;
  return h(
    "div",
    { class: "note", role: "note" },
    rest.length
      ? h("details", {}, h("summary", { text: head }), h("p", { class: "note-text", text: rest.join("\n") }))
      : h("p", { text: head }),
    h("button", { class: "quiet", "data-note-hide": note.version, "aria-label": "hide the note", text: "hide" }),
  );
}
