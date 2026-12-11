import * as ed from "./editor.ts";
import type { Line } from "./grid.ts";
import { openAgent, openView, running, type Effect, type State } from "./state.ts";
import { clean, truncate, width as textWidth } from "./text.ts";

export type Queued = { queued: string; text: string };

/** What a queue row does when clicked: run the held queue, or take that prompt back. */
export type QueueTarget = { kind: "run" } | ({ kind: "queued" } & Queued);

export function queueOf(state: State): Queued[] {
  return openAgent(state)?.queue ?? [];
}

/** The queue waits for a person: no turn runs, so a cancel or a failure stopped it. */
export function held(state: State): boolean {
  return queueOf(state).length > 0 && !running(openView(state));
}

/**
 * The rows over the prompt box: a `warn` row when the queue is held, then the queued prompts
 * oldest first, one line each, the newest saying how to take it back.
 */
export function queueRows(state: State, width: number): { line: Line; target?: QueueTarget }[] {
  const queue = queueOf(state);
  if (!queue.length) return [];
  const { glyphs, keys, layout } = state.settings;
  const rows: { line: Line; target?: QueueTarget }[] = [];
  if (held(state))
    rows.push({ line: [{ text: `${glyphs.waiting} queue held`, style: { fg: "warn" } }, { text: `   ${keys.runQueue[0] ?? ""} runs it`, style: { fg: "textMute" } }], target: { kind: "run" } });
  const room = Math.max(1, layout.queueMaxRows - rows.length);
  const shown = queue.length > room ? queue.slice(0, room - 1) : queue;
  for (const item of shown) {
    const lead = `${glyphs.queued} `;
    const hint = item === queue.at(-1) ? `   ${keys.up[0] ?? ""} takes it back` : "";
    const text = truncate(clean(item.text).replace(/\s*\n\s*/g, " "), Math.max(1, width - textWidth(lead) - textWidth(hint)), glyphs.ellipsis);
    rows.push({ line: [{ text: lead + text, style: { fg: "textMute" } }, ...(hint ? [{ text: hint, style: { fg: "textMute" } }] : [])], target: { kind: "queued", ...item } });
  }
  if (shown.length < queue.length) rows.push({ line: [{ text: `${glyphs.ellipsis} ${queue.length - shown.length} more queued`, style: { fg: "textMute" } }] });
  return rows;
}

/** Takes a queued prompt back into the box: sent back to the core, its text kept. */
export function takeBack(state: State, item: Queued, effects: Effect[]) {
  if (state.open === undefined) return;
  effects.push({ kind: "unqueue", session: state.open, queued: item.queued });
  const text = state.editor.text ? `${state.editor.text}\n${item.text}` : item.text;
  state.editor = { ...ed.emptyEditor(), text, cursor: text.length };
}

export function removeQueued(state: State, item: Queued, effects: Effect[]) {
  if (state.open !== undefined) effects.push({ kind: "unqueue", session: state.open, queued: item.queued });
}

export function runQueue(state: State, effects: Effect[]) {
  if (state.open !== undefined && queueOf(state).length) effects.push({ kind: "runQueue", session: state.open });
}
