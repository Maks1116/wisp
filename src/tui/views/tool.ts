import type { Item } from "../../client/transcript.ts";
import type { Line, Span } from "../grid.ts";
import { wrap } from "../inline.ts";
import { fit } from "../kitty.ts";
import type { Strings } from "../defaults.ts";
import { pendingSummary, summary } from "../summaries.ts";
import { clean, truncate, width as textWidth } from "../text.ts";
import { expandedRows } from "./expanded.ts";
import { spinner } from "./parts.ts";
import { type Ctx, type Push, type Row } from "./transcript.ts";

export type Question = Item & { kind: "question" };

/** Leaving plan mode: its question shows the plan, and its choices read as about the plan. */
const PLAN_TOOL = "ExitPlanMode";

/** A choice's words. On leaving plan mode (known by the tool, or the title Claude Code gives it), the theme's. */
export function choiceLabel(strings: Strings, question: Question, choice: Question["choices"][number], tool?: string): string {
  const plan = (tool ?? question.title) === PLAN_TOOL;
  return plan && choice.kind === "allow" ? strings.approvePlan : plan && choice.kind === "reject" ? strings.keepPlanning : choice.label;
}

/** A tool call's line, its open question or answer mark, and when expanded its input and output. The caller lays out its children. */
export function toolRows(item: Item & { kind: "tool" }, ctx: Ctx, width: number, prefix: Span[], rows: Row[]) {
  const { glyphs, layout } = ctx.settings;
  const inner = width - textWidth(prefix.map((s) => s.text).join(""));
  const push: Push = (line, extra = {}) => rows.push({ line: [...prefix, ...line], ...extra });
  const open = ctx.expanded.has(item.call);
  const result = item.result;
  const question = ctx.questions?.get(item.call);
  const choice = question?.choices.find((c) => c.id === question.answer);
  const denied = result?.denied;
  const rejected = choice?.kind === "reject" || !!denied;
  const failed = result && !result.ok && !rejected;
  const markerWidth = Math.max(...[glyphs.collapsed, glyphs.expanded, ...glyphs.spinner].map(textWidth));
  const markerText = !result ? spinner(glyphs, ctx.now) : open ? glyphs.expanded : glyphs.collapsed;
  const marker = {
    text: markerText + " ".repeat(markerWidth - textWidth(markerText)),
    style: { fg: !result ? (question?.answer === undefined && question ? "warn" : "accent") : failed ? "error" : rejected ? "warn" : "textMute" },
  };
  const title = truncate(clean(item.title), Math.max(1, inner - 2), glyphs.ellipsis);
  const head: Line = [marker, { text: " " }, { text: title, style: { fg: failed ? "error" : rejected ? "textDim" : "text" } }];
  const room = inner - textWidth(title) - 5;
  const tail = (text: string, fg: string, max: number) => {
    if (text && room > 4) head.push({ text: "   " + truncate(text, Math.min(room, max), glyphs.ellipsis), style: { fg } });
  };
  if (denied) tail(["denied", denied.reason && clean(denied.reason)].filter(Boolean).join(": "), "warn", layout.failureWidth);
  else if (rejected) tail("rejected by you", "warn", layout.summaryWidth);
  else if (question && question.answer === null) tail("withdrawn", "textMute", layout.summaryWidth);
  else if (result && !open) {
    const text = result.text;
    if (failed) tail(clean(firstLine(text)), "error", layout.failureWidth);
    else tail([choice?.kind === "allow_always" ? "always allowed" : choice ? glyphs.allowed : "", clean(summary(item.name, item.input, text, glyphs, result.images, result.change)).trim()].filter(Boolean).join("  "), "textMute", layout.summaryWidth);
  } else if (!result && !open && pendingSummary(item.name, item.input, glyphs)) tail(pendingSummary(item.name, item.input, glyphs), "textMute", layout.summaryWidth);
  else if (choice?.kind === "allow_always") tail("always allowed", "textMute", layout.summaryWidth);
  push(head, { target: item.call });
  const pad: Span = { text: "  " };
  const asking = question && question.answer === undefined;
  const plan = asking && item.name === PLAN_TOOL;
  if (open || plan) for (const row of expandedRows(item, ctx, inner - 2)) push([pad, ...row.line], { target: row.target });
  if (asking) questionBlock(question, ctx, inner, push, item.name);
  for (const image of result?.images ?? []) {
    const menu = { kind: "image" as const, path: image.path };
    const box = fit(image, ctx.graphics, Math.min(inner - 2, layout.imageMaxCols), layout.imageMaxRows);
    if (!box) {
      const size = image.width && image.height ? `${image.width}${glyphs.times}${image.height}  ` : "";
      push([pad, { text: truncate(`image ${size}${image.path}`, inner - 2, glyphs.ellipsis), style: { fg: "textMute" } }], { menu });
      continue;
    }
    for (let row = 0; row < box.rows; row++) push([pad], { image: { ...box, row }, menu });
  }
}

/** An open question: a `warn` block with the title and the keys that answer it. */
export function questionBlock(item: Question, ctx: Ctx, inner: number, push: Push, tool?: string) {
  const { glyphs, keys, strings } = ctx.settings;
  const rule: Span = { text: glyphs.ruleVertical + " ", style: { fg: "warn" } };
  for (const line of wrap([{ text: `${glyphs.question} ${clean(item.title)}`, style: { fg: "warn", bold: true } }], inner - 2)) push([rule, ...line]);
  if (item.subagent !== undefined) {
    const name = clean(ctx.subagentNames?.get(item.subagent) || "") || "a subagent";
    push([rule, { text: truncate(`asked by the subagent ${name}`, inner - 2, glyphs.ellipsis), style: { fg: "textDim" } }]);
  }
  const hints = item.choices.flatMap((c, i) => {
    const chord = (c.kind === "allow" ? keys.answerAllow : c.kind === "allow_always" ? keys.answerAlways : keys.answerReject)[0] ?? "";
    return [...(i ? [{ text: "   " }] : []), { text: chord, style: { fg: "warn", bold: true } }, { text: ` ${choiceLabel(strings, item, c, tool)}`, style: { fg: "text" } }];
  });
  for (const line of wrap(hints, inner - 2)) push([rule, ...line]);
}

function firstLine(text: string): string {
  const trimmed = text.trimStart();
  const end = trimmed.indexOf("\n");
  return end === -1 ? trimmed : trimmed.slice(0, end);
}
