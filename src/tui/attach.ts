import { byteSize, pastedPath, plainPath } from "../client/picture.ts";
import { insert } from "./editor.ts";
import type { Line } from "./grid.ts";
import { type Effect, notice, type State } from "./state.ts";
import { width as textWidth, truncate } from "./text.ts";

/**
 * A picture waiting to go with the next prompt: a file on this machine (`path`), or bytes from the
 * clipboard or a shrunk copy (`bytes`). `size` is what it weighs as sent.
 */
export type Attachment = {
  mime: string;
  size: number;
  width?: number;
  height?: number;
  path?: string;
  bytes?: Uint8Array;
};

const key = (state: State) => state.open ?? "";

export const attachedOf = (state: State): Attachment[] => state.attachments.get(key(state)) ?? [];

export function attach(state: State, a: Attachment, session = key(state)) {
  state.attachments.set(session, [...(state.attachments.get(session) ?? []), a]);
}

export function detach(state: State, index: number) {
  const left = attachedOf(state).filter((_, i) => i !== index);
  if (left.length) state.attachments.set(key(state), left);
  else state.attachments.delete(key(state));
}

export function takeAttached(state: State): { images?: Attachment[] } {
  const all = attachedOf(state);
  state.attachments.delete(key(state));
  return all.length ? { images: all } : {};
}

/**
 * A paste that is a picture's path becomes an attachment (the runtime reads it, and puts the text
 * back if it is not a picture). An empty paste asks the clipboard for a picture. True when handled.
 */
export function pasted(state: State, text: string, effects: Effect[]): boolean {
  if (!text.trim()) {
    effects.push({ kind: "pasteImage" });
    return true;
  }
  // A path pasted after a command such as /send is that command's path, never an attachment.
  if (/^\/[\w-]+\s/.test(state.editor.text)) {
    const plain = plainPath(text);
    if (!plain) return false;
    state.editor = insert(state.editor, plain);
    return true;
  }
  const path = pastedPath(text);
  if (!path) return false;
  effects.push({ kind: "attachPath", path, text });
  return true;
}

/** Backspace in an empty box takes off the last picture. True when it did. */
export function backspaced(state: State): boolean {
  const all = attachedOf(state);
  if (state.editor.text || !all.length) return false;
  detach(state, all.length - 1);
  notice(state, "image removed");
  return true;
}

/** How a chip reads: `[image 1  1920x1080  412 KB]`. */
export function chipText(state: State, a: Attachment, i: number): string {
  const { glyphs } = state.settings;
  const size = a.width && a.height ? `  ${a.width}${glyphs.times}${a.height}` : "";
  return `[image ${i + 1}${size}  ${byteSize(a.size)}]`;
}

export function chipRow(
  state: State,
  width: number,
): { line: Line; chips: { from: number; to: number }[] } | undefined {
  const all = attachedOf(state);
  if (!all.length) return undefined;
  const { glyphs, keys } = state.settings;
  const line: Line = [];
  const chips: { from: number; to: number }[] = [];
  let x = 0;
  all.forEach((a, i) => {
    const text = chipText(state, a, i);
    if (x + textWidth(text) > width) return;
    chips.push({ from: x, to: x + textWidth(text) });
    line.push({ text, style: { fg: "accent" } }, { text: "  " });
    x += textWidth(text) + 2;
  });
  const hint = `${keys.backspace[0] ?? ""} - remove`;
  if (x + textWidth(hint) + 1 <= width) {
    line.push({ text: hint, style: { fg: "textMute" } });
  } else if (chips.length < all.length) {
    line.push({
      text: truncate(`${all.length - chips.length} more`, width - x, glyphs.ellipsis),
      style: { fg: "textMute" },
    });
  }
  return { line, chips };
}

export function chipClicked(state: State, x: number, width: number) {
  const at = chipRow(state, width)?.chips.findIndex((c) => x >= c.from && x < c.to) ?? -1;
  if (at !== -1) detach(state, at);
}
