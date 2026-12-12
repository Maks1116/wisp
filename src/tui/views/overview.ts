import type { Grid, Line, Span } from "../grid.ts";
import { overviewRows, overviewSelected, type OverviewRow } from "../overview.ts";
import { openView, type State } from "../state.ts";
import { clean, truncate, width as textWidth } from "../text.ts";
import { seconds, spinner, tokens } from "./parts.ts";
import { activity } from "./subagent.ts";
import { itemsRows, type Ctx, type Row } from "./transcript.ts";

type Area = { x: number; y: number; width: number; height: number };

/** The main column's width, as the frame lays it out. */
function mainWidth(state: State): number {
  const { width } = state.size;
  const { layout } = state.settings;
  return width - (state.sidebar && layout.sidebarWidth > 0 && width >= layout.sidebarWidth + 40 ? layout.sidebarWidth : 0) - 2;
}

/**
 * How the overview is laid out in `width`: the list's rows, and the preview beside the list when
 * the panel is at least `[layout] overviewBeside` wide, else under it. `body` is the rows under the title.
 */
export function overviewLayout(state: State, width = mainWidth(state)) {
  const { layout } = state.settings;
  const count = overviewRows(openView(state)).length;
  const list = Math.max(1, Math.min(layout.overviewRows, count));
  const preview = layout.overviewPreview && count > 0 ? layout.overviewPreviewRows : 0;
  const beside = preview > 0 && width >= layout.overviewBeside;
  const room = Math.max(3, state.size.height - 8);
  const body = Math.min(room, beside ? Math.max(list, preview) : list + (preview ? 1 + preview : 0));
  const listWidth = beside ? Math.max(30, Math.floor((width * layout.overviewListPercent) / 100)) : width;
  return { list: Math.min(list, beside ? body : Math.max(1, body - (preview ? 2 : 0))), preview, beside, body, listWidth };
}

/** The overview: a title, the list, and the selected subagent's preview beside or under it. */
export function drawOverview(state: State, grid: Grid, area: Area) {
  const panel = state.panel!;
  const rows = overviewRows(openView(state));
  const at = overviewSelected(state, rows);
  const lay = overviewLayout(state, area.width);
  const end = area.x + area.width;
  grid.put(area.x, area.y, panel.title, { fg: "text", bold: true }, end);
  const hint = "enter shows it in the transcript";
  if (textWidth(hint) + 14 < area.width) grid.put(end - textWidth(hint), area.y, hint, { fg: "textMute" });
  panel.top = Math.max(0, Math.min(panel.top, rows.length - lay.list));
  if (at < panel.top) panel.top = at;
  if (at >= panel.top + lay.list) panel.top = at - lay.list + 1;
  rows.slice(panel.top, panel.top + lay.list).forEach((row, i) => drawRow(state, grid, row, panel.top + i === at, area.x, area.y + 1 + i, lay.listWidth));
  const sub = rows[at]?.sub;
  if (!lay.preview || !sub) return;
  const { glyphs } = state.settings;
  const box = lay.beside
    ? { x: area.x + lay.listWidth + 3, y: area.y + 1, width: area.width - lay.listWidth - 3, height: lay.body }
    : { x: area.x, y: area.y + 2 + lay.list, width: area.width, height: lay.body - lay.list - 1 };
  if (lay.beside) for (let y = 0; y < lay.body; y++) grid.put(area.x + lay.listWidth + 1, area.y + 1 + y, glyphs.ruleVertical, { fg: "border" });
  else grid.put(area.x, area.y + 1 + lay.list, glyphs.rule.repeat(area.width), { fg: "border" }, end);
  preview(state, grid, rows[at]!, box);
}

/** One subagent: its state mark, description and kind, what it does now or how it ended, and its time. */
function drawRow(state: State, grid: Grid, row: OverviewRow, selected: boolean, x: number, y: number, w: number) {
  const { glyphs } = state.settings;
  const { sub } = row;
  const bg = selected ? "accent" : "none";
  const fg = (role: string) => (selected ? "onAccent" : role);
  if (selected) grid.fill(x, y, w, 1, { fg: "onAccent", bg });
  const outcome = sub.ended?.outcome;
  const mark: Span = row.question
    ? { text: glyphs.waiting, style: { fg: fg("warn"), bg, bold: true } }
    : !sub.ended
      ? { text: spinner(glyphs, state.now), style: { fg: fg("accent"), bg } }
      : { text: outcome === "completed" ? glyphs.allowed || glyphs.bullet : glyphs.failed, style: { fg: fg(outcome === "completed" ? "success" : outcome === "failed" ? "error" : "warn"), bg } };
  const time = sub.ended
    ? [sub.ended.usage && `${tokens(sub.ended.usage.tokens)} tokens`, sub.ended.usage && seconds(sub.ended.usage.durationMs)].filter(Boolean).join("   ")
    : sub.started ? seconds(Math.max(0, state.now - sub.started)) : "";
  const right = time ? `  ${time}` : "";
  const room = w - textWidth(right) - 2 * row.depth - 2;
  const name = truncate(clean(sub.description) || "a subagent", Math.max(8, Math.min(room - 2, 40)), glyphs.ellipsis);
  const line: Line = [{ text: "  ".repeat(row.depth), style: { bg } }, mark, { text: " " + name, style: { fg: fg("text"), bg, bold: true } }];
  const left = room - textWidth(name);
  if (sub.type && left - textWidth(sub.type) - 2 >= 16) line.push({ text: `  ${sub.type}`, style: { fg: fg("textMute"), bg } });
  const doing = row.question
    ? "waiting for you"
    : sub.ended
      ? outcome === "completed" ? "done" : `${outcome}${sub.ended.message ? `: ${clean(sub.ended.message)}` : ""}`
      : (activity(sub.items, ctxOf(state)) ?? []).map((s) => s.text).join("").trim();
  if (doing) line.push({ text: `   ${doing}`, style: { fg: fg(row.question ? "warn" : "textDim"), bg } });
  grid.line(x, y, clip(line, w - textWidth(right) - 1, glyphs.ellipsis), x + w - textWidth(right));
  if (right) grid.put(x + w - textWidth(right), y, right, { fg: fg("textMute"), bg }, x + w);
}

/** What it was asked, at most three rows, then the tail of its own transcript, drawn as the transcript is. */
function preview(state: State, grid: Grid, row: OverviewRow, box: Area) {
  const { sub } = row;
  const ctx = ctxOf(state);
  const lines: Row[] = [];
  if (sub.prompt) {
    const asked: Row[] = [];
    itemsRows([{ kind: "message", id: `overview:${sub.id}:prompt`, text: sub.prompt, done: true }], ctx, box.width - 2, [{ text: "  " }], asked, "start");
    const shown = asked.filter((r) => r.line.some((s) => s.text.trim())).slice(0, 3);
    lines.push({ line: [{ text: "asked to", style: { fg: "textMute", italic: true } }] }, ...shown, { line: [] });
  }
  const body: Row[] = [];
  itemsRows(sub.items, { ...ctx, turnEnded: row.ended }, box.width, [], body, "start");
  if (!body.length) body.push({ line: [{ text: sub.ended ? "it said nothing" : "nothing yet", style: { fg: "textMute" } }] });
  const tail = body.slice(Math.max(0, body.length - Math.max(1, box.height - lines.length)));
  [...lines, ...tail].slice(0, box.height).forEach((r, i) => grid.line(box.x, box.y + i, r.line, box.x + box.width));
}

function ctxOf(state: State): Ctx {
  const view = openView(state)!;
  return { settings: state.settings, me: state.me, now: state.now, expanded: view.expanded, folded: view.folded, full: view.full, subagentsOpen: view.subagentsOpen ?? state.settings.layout.subagentsOpen, graphics: state.graphics, marks: view.marks };
}

/** Spans cut to `room` cells, the last one ending in an ellipsis when cut. */
function clip(line: Line, room: number, ellipsis: string): Line {
  const out: Line = [];
  let left = room;
  for (const span of line) {
    if (left <= 0) break;
    const w = textWidth(span.text);
    out.push(w <= left ? span : { ...span, text: truncate(span.text, left, ellipsis) });
    left -= w;
  }
  return out;
}
