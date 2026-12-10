import type { Item } from "../../client/transcript.ts";
import type { Line, Span } from "../grid.ts";
import { chop, wrap } from "../inline.ts";
import { codeBlock, markdown } from "../markdown.ts";
import { clean, width as textWidth } from "../text.ts";
import type { Ctx } from "./transcript.ts";

type Tool = Item & { kind: "tool" };
type Out = { line: Line; target?: string }[];
type Input = Record<string, unknown>;
type Show = (input: Input, tool: Tool, b: Builder) => void;

/** What an expanded tool call shows, by tool name; a tool not listed shows its fields and result. */
const FORMS: Record<string, Show> = {
  Write: (input, tool, b) => {
    b.dim(str(input.file_path));
    b.code(str(input.content), lang(input.file_path));
    if (tool.result && !tool.result.ok) b.text(tool.result.text, "error");
  },
  Edit: (input, tool, b) => {
    b.dim(str(input.file_path));
    b.diff(str(input.old_string), str(input.new_string));
    if (tool.result && !tool.result.ok) b.text(tool.result.text, "error");
  },
  MultiEdit: (input, tool, b) => {
    b.dim(str(input.file_path));
    for (const edit of Array.isArray(input.edits) ? (input.edits as Input[]) : []) b.diff(str(edit.old_string), str(edit.new_string));
    if (tool.result && !tool.result.ok) b.text(tool.result.text, "error");
  },
  Bash: (input, tool, b) => {
    b.code(str(input.command), "sh");
    if (tool.result) b.text(tool.result.text, tool.result.ok ? "text" : "error");
  },
  Read: (input, tool, b) => {
    const from = Number(input.offset) || 0;
    const range = input.limit ? `  lines ${from || 1}–${from + Number(input.limit)}` : from ? `  from line ${from}` : "";
    b.dim(str(input.file_path) + range);
    if (tool.result?.ok) b.code(unnumbered(tool.result.text), lang(input.file_path));
    else if (tool.result) b.text(tool.result.text, "error");
  },
  Grep: (input, tool, b) => search(input, tool, b),
  Glob: (input, tool, b) => search(input, tool, b),
  Agent: (input, _, b) => b.markdown(str(input.prompt ?? input.description)),
  Task: (input, _, b) => b.markdown(str(input.prompt ?? input.description)),
};

function search(input: Input, tool: Tool, b: Builder) {
  b.dim([str(input.pattern), str(input.path)].filter(Boolean).join("  "));
  if (tool.result) b.text(tool.result.text, tool.result.ok ? "textDim" : "error");
}

/** The rows under an expanded call; long parts stop after `[layout].expandLines` unless shown in full. */
export function expandedRows(tool: Tool, ctx: Ctx, width: number): Out {
  const b = builder(tool, ctx, width);
  const input = typeof tool.input === "object" && tool.input !== null ? (tool.input as Input) : {};
  const form = FORMS[tool.name];
  if (form) form(input, tool, b);
  else {
    b.fields(input);
    if (tool.result) b.text(tool.result.text, tool.result.ok ? "textDim" : "error");
  }
  return b.out;
}

type Builder = ReturnType<typeof builder>;

function builder(tool: Tool, ctx: Ctx, width: number) {
  const { glyphs, layout } = ctx.settings;
  const out: Out = [];
  const full = ctx.full?.has(tool.call);
  const capped = (lines: Line[]) => {
    const max = layout.expandLines;
    if (full || lines.length <= max) return void out.push(...lines.map((line) => ({ line })));
    out.push(...lines.slice(0, max).map((line) => ({ line })));
    out.push({ line: [{ text: `${glyphs.ellipsis} ${lines.length - max} more lines`, style: { fg: "textMute" } }], target: `full:${tool.call}` });
  };
  return {
    out,
    dim(text: string) {
      if (text) out.push(...wrap([{ text: clean(text), style: { fg: "textMute" } }], width).map((line) => ({ line })));
    },
    code(text: string, language: string) {
      capped(codeBlock(clean(text).replace(/\n$/, "").split("\n"), language, width, glyphs));
    },
    text(text: string, fg: string) {
      const body = clean(text).trimEnd();
      if (body) capped(body.split("\n").flatMap((raw) => chop(raw, width).map((piece): Line => [{ text: piece, style: { fg } }])));
    },
    markdown(text: string) {
      if (text) capped(markdown(text, width, glyphs, { fg: "textDim" }));
    },
    diff(before: string, after: string) {
      capped(diff(clean(before), clean(after), width));
    },
    fields(input: Input) {
      capped(fieldLines(input, width, 0));
    },
  };
}

/** Removed lines then added ones, with the lines both share at the edges as context. */
export function diff(before: string, after: string, width: number): Line[] {
  const a = before ? before.split("\n") : [];
  const b = after ? after.split("\n") : [];
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const row = (mark: string, text: string, fg: string) => chop(text, width - 2).map((piece, i): Line => [{ text: (i ? " " : mark) + " " + piece, style: { fg } }]);
  return [
    ...a.slice(0, head).flatMap((l) => row(" ", l, "textDim")),
    ...a.slice(head, a.length - tail).flatMap((l) => row("-", l, "error")),
    ...b.slice(head, b.length - tail).flatMap((l) => row("+", l, "success")),
    ...a.slice(a.length - tail).flatMap((l) => row(" ", l, "textDim")),
  ];
}

/** Input fields as `name  value`, strings as they are, nested values indented. */
function fieldLines(value: Input, width: number, depth: number): Line[] {
  const out: Line[] = [];
  const indent = "  ".repeat(depth);
  for (const [name, v] of Object.entries(value)) {
    const label: Span = { text: `${indent}${name}  `, style: { fg: "textMute" } };
    if (typeof v === "string" && !v.includes("\n")) out.push(...wrap([{ text: clean(v), style: { fg: "text" } }], width, [label], [{ text: " ".repeat(textWidth(label.text)) }]));
    else if (typeof v === "string") {
      out.push([label]);
      for (const raw of clean(v).trimEnd().split("\n")) for (const piece of chop(raw, width - indent.length - 2)) out.push([{ text: `${indent}  ${piece}`, style: { fg: "text" } }]);
    } else if (v && typeof v === "object") {
      out.push([label]);
      out.push(...fieldLines(Array.isArray(v) ? Object.fromEntries(v.map((x, i) => [String(i + 1), x])) : (v as Input), width, depth + 1));
    } else out.push([label, { text: String(v), style: { fg: "text" } }]);
  }
  return out;
}

const str = (v: unknown) => (typeof v === "string" ? v : v === undefined || v === null ? "" : String(v));

function lang(path: unknown): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(str(path));
  return m ? m[1]!.toLowerCase() : "";
}

/** Strips `cat -n` style numbers (`   12\t` or `12→`) when every line has one. */
export function unnumbered(text: string): string {
  const lines = text.replace(/\n$/, "").split("\n");
  const numbered = /^\s*\d+(\t|→)/;
  return lines.every((l) => numbered.test(l) || !l.trim()) ? lines.map((l) => l.replace(numbered, "")).join("\n") : text;
}
