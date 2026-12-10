import type { Item } from "../../client/transcript.ts";
import type { Line, Span } from "../grid.ts";
import { wrap } from "../inline.ts";
import { fit } from "../kitty.ts";
import { summary } from "../summaries.ts";
import { clean, truncate, width as textWidth } from "../text.ts";
import { expandedRows } from "./expanded.ts";
import { spinner } from "./parts.ts";
import { itemsRows, type Ctx, type Push, type Row } from "./transcript.ts";

export type Question = Item & { kind: "question" };

/** A tool call's line, its open question or answer mark, and when expanded its input and output. */
export function toolRows(item: Item & { kind: "tool" }, ctx: Ctx, width: number, prefix: Span[], rows: Row[]) {
  const { glyphs, layout } = ctx.settings;
  const inner = width - textWidth(prefix.map((s) => s.text).join(""));
  const push: Push = (line, extra = {}) => rows.push({ line: [...prefix, ...line], ...extra });
  const open = ctx.expanded.has(item.call);
  const result = item.result;
  const question = ctx.questions?.get(item.call);
  const choice = question?.choices.find((c) => c.id === question.answer);
  const rejected = choice?.kind === "reject";
  const failed = result && !result.ok && !rejected;
  const markerWidth = Math.max(...[glyphs.collapsed, glyphs.expanded, ...glyphs.spinner].map(textWidth));
  const markerText = !result ? spinner(glyphs, ctx.now) : open ? glyphs.expanded : glyphs.collapsed;
  const marker = {
    text: markerText + " ".repeat(markerWidth - textWidth(markerText)),
    style: { fg: !result ? (question?.answer === undefined && question ? "warn" : "accent") : failed ? "error" : rejected ? "warn" : "textMute" },
  };
  const title = truncate(clean(item.title), Math.max(1, inner - 2));
  const head: Line = [marker, { text: " " }, { text: title, style: { fg: failed ? "error" : rejected ? "textDim" : "text" } }];
  const room = inner - textWidth(title) - 5;
  const tail = (text: string, fg: string, max: number) => {
    if (text && room > 4) head.push({ text: "   " + truncate(text, Math.min(room, max)), style: { fg } });
  };
  if (rejected) tail("rejected by you", "warn", layout.summaryWidth);
  else if (question && question.answer === null) tail("withdrawn", "textMute", layout.summaryWidth);
  else if (result && !open) {
    const text = clean(result.text).trim();
    if (failed) tail(text.split("\n")[0] ?? "", "error", layout.failureWidth);
    else tail([choice?.kind === "allow_always" ? "always allowed" : choice ? glyphs.allowed : "", summary(item.name, item.input, text)].filter(Boolean).join("  "), "textMute", layout.summaryWidth);
  } else if (choice?.kind === "allow_always") tail("always allowed", "textMute", layout.summaryWidth);
  push(head, { target: item.call });
  if (question && question.answer === undefined) questionBlock(question, ctx, inner, push);
  const pad: Span = { text: "  " };
  if (open) for (const row of expandedRows(item, ctx, inner - 2)) push([pad, ...row.line], { target: row.target });
  for (const image of result?.images ?? []) {
    const box = fit(image, ctx.graphics, inner - 2, layout.imageMaxRows);
    if (!box) {
      const size = image.width && image.height ? `${image.width}×${image.height}  ` : "";
      push([pad, { text: truncate(`image ${size}${image.path}`, inner - 2), style: { fg: "textMute" } }]);
      continue;
    }
    for (let row = 0; row < box.rows; row++) push([pad], { image: { ...box, row } });
  }
  const nest: Span[] = [...prefix, { text: glyphs.nestRule + " ", style: { fg: "border" } }];
  if (item.children.length && ctx.folded.has(item.call)) {
    const n = item.children.length;
    rows.push({ line: [...nest, { text: `${glyphs.collapsed} ${n} step${n === 1 ? "" : "s"}`, style: { fg: "textMute" } }], target: `fold:${item.call}` });
    return;
  }
  itemsRows(item.children, ctx, width, nest, rows, "start");
}

/** An open question: a `warn` block with the title and the keys that answer it. */
export function questionBlock(item: Question, ctx: Ctx, inner: number, push: Push) {
  const { glyphs, keys } = ctx.settings;
  const rule: Span = { text: glyphs.ruleVertical + " ", style: { fg: "warn" } };
  for (const line of wrap([{ text: `${glyphs.question} ${clean(item.title)}`, style: { fg: "warn", bold: true } }], inner - 2)) push([rule, ...line]);
  const hints = item.choices.flatMap((c, i) => {
    const chord = (c.kind === "allow" ? keys.answerAllow : c.kind === "allow_always" ? keys.answerAlways : keys.answerReject)[0] ?? "";
    return [...(i ? [{ text: "   " }] : []), { text: chord, style: { fg: "warn", bold: true } }, { text: ` ${c.label}`, style: { fg: "text" } }];
  });
  for (const line of wrap(hints, inner - 2)) push([rule, ...line]);
}
