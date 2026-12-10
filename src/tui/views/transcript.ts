import type { Item, Transcript, Turn } from "../../client/transcript.ts";
import type { Line, Span } from "../grid.ts";
import { wrap } from "../inline.ts";
import type { Box } from "../kitty.ts";
import { markdown } from "../markdown.ts";
import type { Settings } from "../settings.ts";
import type { Graphics } from "../state.ts";
import { clean, truncate, width as textWidth } from "../text.ts";
import { cost, pill, seconds, spinner, tokens } from "./parts.ts";
import { gap, kindOf, type Kind } from "./spacing.ts";
import { questionBlock, toolRows, type Question } from "./tool.ts";

export type Row = { line: Line; target?: string; image?: Box & { row: number } };

export type Ctx = {
  settings: Settings;
  me: string;
  now: number;
  expanded: Set<string>;
  folded: Set<string>;
  /** Expanded calls shown without the line cap. */
  full?: Set<string>;
  graphics: Graphics;
  /** This turn's questions by the call they ask about, shown with that call. */
  questions?: Map<string, Question>;
};

export type Push = (line: Line, extra?: Partial<Row>) => void;

const cache = new WeakMap<object, { key: string; lines: Line[] }>();

function memo(item: object, key: string, make: () => Line[]): Line[] {
  const hit = cache.get(item);
  if (hit && hit.key === key) return hit.lines;
  const lines = make();
  cache.set(item, { key, lines });
  return lines;
}

/** Every row of a session's transcript at `width` cells; the pane shows a window of them. */
export function transcriptRows(t: Transcript, ctx: Ctx, width: number): Row[] {
  const rows: Row[] = [];
  t.turns.forEach((turn, n) => {
    if (n > 0) rows.push({ line: [] });
    turnRows(turn, ctx, width, rows);
  });
  for (const [id, agent] of Object.entries(t.agents)) {
    if ((agent.state === "failed" || agent.state === "needs_login") && agent.message) {
      const role = agent.state === "failed" ? "error" : "warn";
      rows.push({ line: [] });
      for (const line of wrap([{ text: `${id} ${agent.state === "failed" ? "failed" : "needs login"}: ${clean(agent.message)}`, style: { fg: role } }], width)) rows.push({ line });
    }
  }
  return rows;
}

function turnRows(turn: Turn, ctx: Ctx, width: number, rows: Row[]) {
  const { glyphs } = ctx.settings;
  const name = turn.by.kind === "user" ? turn.by.name : turn.by.kind === "agent" ? turn.by.agent : "core";
  const head = pill(name, "accent2", glyphs);
  const indent = textWidth(head.map((s) => s.text).join("")) + 1;
  const prompt = memo(turn, `${width}`, () => wrap([{ text: clean(turn.prompt) }], width, [...head, { text: " " }], [{ text: " ".repeat(indent) }]));
  for (const line of prompt) rows.push({ line });
  const questions = new Map<string, Question>();
  const calls = new Set<string>();
  collect(turn.items, questions, calls);
  const turnCtx = { ...ctx, questions };
  const items = turn.items.filter((i) => !(i.kind === "question" && calls.has(i.call)));
  itemsRows(items, turnCtx, width, [], rows, "prompt");
  rows.push({ line: [] });
  if (!turn.ended) {
    const what = turn.cancelRequested ? "cancelling" : "working";
    rows.push({ line: [{ text: spinner(glyphs, ctx.now), style: { fg: "accent" } }, { text: ` ${what}`, style: { fg: "textMute" } }] });
  } else rows.push({ line: endLine(turn, width) });
}

function collect(items: Item[], questions: Map<string, Question>, calls: Set<string>) {
  for (const item of items) {
    if (item.kind === "question") questions.set(item.call, item);
    if (item.kind === "tool") {
      calls.add(item.call);
      collect(item.children, questions, calls);
    }
  }
}

/** Items in order, with the blank rows `gap` asks for between neighbours. */
export function itemsRows(items: Item[], ctx: Ctx, width: number, prefix: Span[], rows: Row[], before: Kind = "step") {
  let previous = before;
  for (const item of items) {
    const kind = kindOf(item, ctx.expanded);
    if (gap(previous, kind)) rows.push({ line: prefix.length ? [...prefix] : [] });
    itemRows(item, ctx, width, prefix, rows);
    previous = kind;
  }
}

function endLine(turn: Turn, width: number): Line {
  const end = turn.ended!;
  const parts: Span[] = [];
  if (end.reason !== "completed") parts.push({ text: end.reason + (end.message ? `: ${clean(end.message)}` : ""), style: { fg: end.reason === "failed" ? "error" : "textDim" } });
  const u = end.usage;
  if (u) {
    parts.push({ text: seconds(u.durationMs), style: { fg: "textMute" } });
    parts.push({ text: `${tokens(u.input + u.cacheRead + u.cacheWrite)} in  ${tokens(u.output)} out`, style: { fg: "textMute" } });
    if (u.costUsd !== undefined) parts.push({ text: cost(u.costUsd), style: { fg: "textMute" } });
  }
  const line = parts.flatMap((p, i) => (i ? [{ text: "   " }, p] : [p]));
  let used = 0;
  return line.map((s) => {
    const room = Math.max(0, width - used);
    const text = truncate(s.text, room);
    used += textWidth(text);
    return { ...s, text };
  });
}

function itemRows(item: Item, ctx: Ctx, width: number, prefix: Span[], rows: Row[]) {
  const { glyphs } = ctx.settings;
  const inner = width - textWidth(prefix.map((s) => s.text).join(""));
  const push: Push = (line, extra = {}) => rows.push({ line: [...prefix, ...line], ...extra });
  switch (item.kind) {
    case "message":
      for (const line of memo(item, `${inner}`, () => markdown(item.text, inner, glyphs))) push(line);
      return;
    case "thinking": {
      const open = ctx.expanded.has(item.id);
      const count = item.text.split("\n").length;
      push(
        [
          { text: `${glyphs.thinking} thinking`, style: { fg: "textMute", italic: true } },
          { text: `   ${count} line${count === 1 ? "" : "s"}`, style: { fg: "textMute" } },
        ],
        { target: item.id },
      );
      if (open) for (const line of memo(item, `${inner}`, () => markdown(item.text, inner - 2, glyphs, { fg: "textMute" }))) push([{ text: "  " }, ...line]);
      return;
    }
    case "tool":
      return toolRows(item, ctx, width, prefix, rows);
    case "question": {
      if (item.answer === undefined) return questionBlock(item, ctx, inner, push);
      const label = item.answer === null ? "withdrawn" : (item.choices.find((c) => c.id === item.answer)?.label ?? item.answer);
      push([{ text: truncate(`${glyphs.question} ${clean(item.title)}`, Math.max(1, inner - textWidth(label) - 3)), style: { fg: "textDim" } }, { text: `   ${label}`, style: { fg: "textMute" } }]);
      return;
    }
  }
}

