import { plainLine } from "../../client/plain.ts";
import type { Item, Subagent } from "../../client/transcript.ts";
import { inner } from "../../client/transcript.ts";
import type { Line, Span } from "../grid.ts";
import { wrap } from "../inline.ts";
import { clean, truncate, width as textWidth } from "../text.ts";
import { seconds, spinner, tokens } from "./parts.ts";
import { itemsRows, type Ctx, type Row } from "./transcript.ts";

/** A subagent's target and expanded id: a click or a key toggles it against the default. */
export const subagentId = (sub: Subagent) => `sub:${sub.id}`;

export function subagentOpen(sub: Subagent, ctx: Pick<Ctx, "expanded" | "subagentsOpen">): boolean {
  return ctx.expanded.has(subagentId(sub)) !== !!ctx.subagentsOpen;
}

/** Whether a question still waits inside it, nested subagents included. */
const asking = (sub: Subagent, ctx: Ctx) => [...(ctx.questions?.values() ?? [])].some((q) => q.answer === undefined && q.subagent !== undefined && within(sub, q.subagent));
const within = (sub: Subagent, id: string): boolean => sub.id === id || sub.items.some((i) => i.kind === "subagent" && within(i, id));

/** What it is doing now, or did last: its last tool call, text or nested subagent. */
export function activity(items: Item[], ctx: Ctx): Span[] | undefined {
  const { glyphs } = ctx.settings;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    const nested = item.kind === "tool" ? item.children.findLast((c) => c.kind === "subagent") : undefined;
    if (nested?.kind === "subagent") return [{ text: glyphs.bullet, style: { fg: "textMute" } }, { text: ` ${nested.description || "a subagent"}`, style: { fg: "textDim" } }];
    if (item.kind === "tool") return [{ text: item.result ? glyphs.allowed || glyphs.bullet : spinner(glyphs, ctx.now), style: { fg: item.result ? "textMute" : "accent" } }, { text: ` ${clean(item.title)}`, style: { fg: "textDim" } }];
    if (item.kind === "subagent") return [{ text: glyphs.bullet, style: { fg: "textMute" } }, { text: ` ${item.description || "a subagent"}`, style: { fg: "textDim" } }];
    if (item.kind === "message" && item.text.trim()) return [{ text: "" }, { text: clean(item.text.trim().split("\n").at(-1)!), style: { fg: "textDim" } }];
    if (item.kind === "thinking") return [{ text: glyphs.thinking, style: { fg: "textMute" } }, { text: " thinking", style: { fg: "textMute", italic: true } }];
  }
  return undefined;
}

function state(sub: Subagent, ctx: Ctx, ended: boolean): Span {
  const e = sub.ended;
  if (!e) return asking(sub, ctx) ? { text: "waiting for you", style: { fg: "warn", bold: true } } : { text: ended ? "working in the background" : "working", style: { fg: "accent" } };
  const why = e.message ? `: ${clean(e.message)}` : "";
  if (e.outcome === "completed") return { text: "done", style: { fg: "success" } };
  if (e.outcome === "failed") return { text: `failed${why}`, style: { fg: "error" } };
  return { text: `${e.outcome}${why}`, style: { fg: "warn" } };
}

/** Its model and what it spent, once it ended. */
function spent(sub: Subagent): string {
  const e = sub.ended;
  if (!e) return "";
  const u = e.usage;
  return [e.model, u && `${tokens(u.tokens)} tokens`, u && `${u.toolUses} tool call${u.toolUses === 1 ? "" : "s"}`, u && seconds(u.durationMs)].filter(Boolean).join("   ");
}

/**
 * A subagent as one block: its heading with description, kind and state, then collapsed a few
 * lines (what it does now, or what it reported), or expanded its own transcript drawn as the top
 * level is, nested subagents inside. `turnEnded`: it outlives its turn, so it runs in the background.
 */
export function subagentRows(sub: Subagent, ctx: Ctx, width: number, prefix: Span[], rows: Row[], turnEnded: boolean) {
  const { glyphs, layout } = ctx.settings;
  const room = width - textWidth(prefix.map((s) => s.text).join(""));
  const open = subagentOpen(sub, ctx);
  const target = subagentId(sub);
  const marker = !sub.ended && !asking(sub, ctx) ? { text: spinner(glyphs, ctx.now), style: { fg: "accent" } } : { text: open ? glyphs.expanded : glyphs.collapsed, style: { fg: sub.ended?.outcome === "failed" ? "error" : "textMute" } };
  const said = state(sub, ctx, turnEnded);
  const kind = sub.type ? `   ${sub.type}` : "";
  const name = truncate(clean(sub.description) || "a subagent", Math.max(8, room - 2 - textWidth(kind) - textWidth(said.text) - 3), glyphs.ellipsis);
  const head: Line = [marker, { text: " " }, { text: name, style: { fg: "text", bold: true } }];
  if (kind) head.push({ text: truncate(kind, Math.max(0, room - textWidth(name) - 2), glyphs.ellipsis), style: { fg: "textMute" } });
  const used = textWidth(head.map((s) => s.text).join(""));
  if (room - used > 4) head.push({ text: "   " }, { ...said, text: truncate(said.text, room - used - 3, glyphs.ellipsis) });
  const rule: Span = { text: glyphs.nestRule + " ", style: { fg: "border" } };
  const body = [...prefix, rule];
  rows.push({ line: [...prefix, ...head], target, menu: sub.call ? { kind: "tool", call: sub.call } : undefined });
  const cost = spent(sub);
  if (cost) rows.push({ line: [...body, { text: truncate(cost, room - 2, glyphs.ellipsis), style: { fg: "textMute" } }], target });
  if (open) {
    if (sub.prompt) {
      rows.push({ line: [...body, { text: "asked to", style: { fg: "textMute", italic: true } }], target });
      itemsRows([{ kind: "message", id: `${target}:prompt`, text: sub.prompt, done: true }], ctx, width, [...body, { text: "  " }], rows, "start");
      rows.push({ line: [...body], target });
    }
    itemsRows(sub.items, ctx, width, body, rows, "start");
    return;
  }
  let left = Math.max(0, layout.subagentLines - 1 - (cost ? 1 : 0));
  if (!left) return;
  const report = sub.ended?.summary?.trim();
  const lines = report
    ? wrap([{ text: clean(plainLine(report)), style: { fg: "textDim" } }], room - 2)
    : [activity(sub.items, ctx)].filter((l): l is Span[] => !!l).map(([lead, text]) => [lead!, { ...text!, text: truncate(text!.text, Math.max(1, room - 2 - textWidth(lead!.text)), glyphs.ellipsis) }]);
  for (const line of lines.slice(0, left)) {
    const last = --left === 0 && lines.length > layout.subagentLines - 1 - (cost ? 1 : 0);
    rows.push({ line: [...body, ...(last ? endWith(line, glyphs.ellipsis, room - 2) : line)], target });
  }
}

/** A summary cut short ends with an ellipsis. */
function endWith(line: Line, ellipsis: string, room: number): Line {
  const text = line.map((s) => s.text).join("");
  return [{ ...line[0]!, text: textWidth(text) < room ? text + ellipsis : truncate(text + " ", room, ellipsis) }];
}

/** Every subagent in these items, nested ones too, for the expand-all key. */
export function allSubagents(items: Item[]): Subagent[] {
  return items.flatMap((i) => [...(i.kind === "subagent" ? [i] : []), ...allSubagents(inner(i))]);
}

/** The subagents drawn: those not inside a collapsed one. */
export function shownSubagents(items: Item[], ctx: Pick<Ctx, "expanded" | "subagentsOpen">): Subagent[] {
  return items.flatMap((i) =>
    i.kind === "subagent" ? [i, ...(subagentOpen(i, ctx) ? shownSubagents(i.items, ctx) : [])] : shownSubagents(inner(i), ctx),
  );
}
