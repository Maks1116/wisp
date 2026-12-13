import type { FileChange, Image } from "../protocol.ts";
import { diffCounts, hunkFrom } from "./diff.ts";

/** The short text after a finished tool call, by tool name. A tool not listed gets its result's first line. */
const SUMMARIES: Record<string, (input: Record<string, unknown>, text: string, g: Marks) => string> = {
  Write: () => "",
  Edit: (input, _, g) => edits([input], g),
  MultiEdit: (input, _, g) => edits(Array.isArray(input.edits) ? input.edits : [], g),
  Read: (_, text) => count(lines(text).length, "line"),
  Bash: (_, text) => {
    const all = lines(text);
    if (all.length === 1 && all[0]!.length <= 40) return all[0]!;
    return all.length ? count(all.length, "line") : "";
  },
  Grep: (_, text) => {
    const files = /^Found (\d+) files?/.exec(text);
    if (files) return count(Number(files[1]), "file");
    return /^No (matches|files) found/.test(text) ? "no matches" : count(lines(text).length, "match", "matches");
  },
  Glob: (_, text) => (/^No files found/.test(text) ? "no files" : count(lines(text).length, "file")),
};

type Marks = { plus: string; minus: string };

const FILE_TOOLS = new Set(["Edit", "MultiEdit", "Write"]);

/** What an Edit is about to change, counted from its strings while it runs. */
export function pendingSummary(tool: string, input: unknown, g: Marks): string {
  if (tool !== "Edit" && tool !== "MultiEdit") return "";
  return SUMMARIES[tool]!(asRecord(input), "", g);
}

/** Images speak for a result that has them, then the file change the core counted. An empty result says nothing. */
export function summary(
  tool: string,
  input: unknown,
  text: string,
  g: Marks & { times: string },
  images: Image[] = [],
  change?: FileChange,
): string {
  if (images.length > 1) return `${images.length} images`;
  if (images.length === 1) {
    const { width, height } = images[0]!;
    return width && height ? `image ${width}${g.times}${height}` : "image";
  }
  if (change && FILE_TOOLS.has(tool)) return `${g.plus}${change.added} ${g.minus}${change.removed}`;
  if (!text.trim()) return "";
  const make = SUMMARIES[tool];
  if (make) return make(asRecord(input), text, g);
  return lines(text)[0] ?? "";
}

function asRecord(input: unknown): Record<string, unknown> {
  return typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
}

function lines(text: string): string[] {
  return text.split("\n").filter((l) => l.trim());
}

function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function edits(list: unknown[], g: Marks): string {
  const hunks = [];
  for (const e of list) {
    const { old_string, new_string } = (e ?? {}) as Record<string, unknown>;
    if (typeof old_string !== "string" || typeof new_string !== "string") return "";
    hunks.push(hunkFrom(old_string, new_string));
  }
  const { added, removed } = diffCounts(hunks);
  return `${g.plus}${added} ${g.minus}${removed}`;
}
