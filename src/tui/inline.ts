import type { Line, Span, Style } from "./grid.ts";
import { cellWidth, graphemes, width } from "./text.ts";

const word = /[\p{L}\p{N}]/u;

/** Inline Markdown to spans. An emphasis left open (as while text streams) runs to the end. */
export function inline(text: string, base: Style = {}): Span[] {
  const spans: Span[] = [];
  let bold = false;
  let italic = false;
  let strike = false;
  let buf = "";
  const flush = () => {
    if (buf) spans.push({ text: buf, style: { ...base, bold: bold || base.bold, italic: italic || base.italic, strike: strike || base.strike } });
    buf = "";
  };
  for (let i = 0; i < text.length; ) {
    const c = text[i]!;
    const prev = text[i - 1] ?? " ";
    if (c === "\\" && i + 1 < text.length && /[!-/:-@[-`{-~]/.test(text[i + 1]!)) {
      buf += text[i + 1];
      i += 2;
      continue;
    }
    if (c === "`") {
      const run = /^`+/.exec(text.slice(i))![0];
      const end = text.indexOf(run, i + run.length);
      flush();
      const code = end === -1 ? text.slice(i + run.length) : text.slice(i + run.length, end);
      spans.push({ text: run.length > 1 ? code.trim() : code, style: { ...base, fg: "accent2" } });
      i = end === -1 ? text.length : end + run.length;
      continue;
    }
    const two = text.slice(i, i + 2);
    if (two === "**" || two === "__" || two === "~~") {
      const after = text[i + 2] ?? " ";
      const opening = two === "~~" ? !strike : !bold;
      if (opening ? after !== " " && !(two === "__" && word.test(prev)) : prev !== " ") {
        flush();
        if (two === "~~") strike = !strike;
        else bold = !bold;
        i += 2;
        continue;
      }
    }
    if (c === "*" || c === "_") {
      const after = text[i + 1] ?? " ";
      if (italic ? prev !== " " && !(c === "_" && word.test(after)) : after !== " " && !(c === "_" && word.test(prev))) {
        flush();
        italic = !italic;
        i++;
        continue;
      }
    }
    if (c === "[") {
      const m = /^\[([^\]]*)\]\(([^)\s]*)\)/.exec(text.slice(i));
      if (m) {
        flush();
        spans.push(...inline(m[1]!, { ...base, underline: true }));
        if (m[2] && m[2] !== m[1]) spans.push({ text: ` ${m[2]}`, style: { ...base, fg: "textMute" } });
        i += m[0].length;
        continue;
      }
    }
    if (c === "<") {
      const m = /^<(https?:\/\/[^>\s]+)>/.exec(text.slice(i));
      if (m) {
        flush();
        spans.push({ text: m[1]!, style: { ...base, underline: true } });
        i += m[0].length;
        continue;
      }
    }
    buf += c;
    i++;
  }
  flush();
  return spans;
}

/** Word-wraps spans to `max` cells. Later rows start with `rest`, the first with `first`. */
export function wrap(spans: Span[], max: number, first: Line = [], rest: Line = first): Line[] {
  const lines: Line[] = [];
  let line: Line = [...first];
  let used = width(first.map((s) => s.text).join(""));
  const indent = width(rest.map((s) => s.text).join(""));
  let blank = true;
  const newline = () => {
    lines.push(line);
    line = [...rest];
    used = indent;
    blank = true;
  };
  const add = (text: string, style: Style | undefined) => {
    line.push({ text, style });
    used += width(text);
    blank = false;
  };
  for (const span of spans) {
    for (const piece of span.text.split(/( +)/)) {
      if (!piece) continue;
      const w = width(piece);
      if (piece.startsWith(" ")) {
        if (blank) continue;
        if (used + w > max) newline();
        else add(piece, span.style);
        continue;
      }
      if (used + w > max && !blank) newline();
      if (used + w <= max) {
        add(piece, span.style);
        continue;
      }
      for (const g of graphemes(piece)) {
        const gw = cellWidth(g);
        if (used + gw > max && !blank) newline();
        add(g, span.style);
      }
    }
  }
  if (!blank || lines.length === 0) lines.push(line);
  return lines.map(trimEnd);
}

export function trimEnd(line: Line): Line {
  const last = line.at(-1);
  if (last && last.text.endsWith(" ")) return [...line.slice(0, -1), { ...last, text: last.text.trimEnd() }];
  return line;
}

export const plain = (spans: Span[]) => spans.map((s) => s.text).join("");

/** Breaks preformatted text at `max` cells, keeping its spaces. */
export function chop(line: string, max: number): string[] {
  const out: string[] = [];
  let cur = "";
  let used = 0;
  for (const ch of graphemes(line)) {
    const w = cellWidth(ch);
    if (used + w > max && cur) {
      out.push(cur);
      cur = "";
      used = 0;
    }
    cur += ch;
    used += w;
  }
  out.push(cur);
  return out;
}
