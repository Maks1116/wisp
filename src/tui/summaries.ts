import type { Image } from "../protocol.ts";
import { diffCounts, hunkFrom } from "./diff.ts";

/**
 * The short text after a finished tool call, by tool name. A tool not listed gets its result's
 * first line. The view caps whatever comes back.
 */
const SUMMARIES: Record<string, (input: Record<string, unknown>, text: string, g: Marks) => string> = {
  Write: () => "",
  Edit: (input, _, g) => edits([input], g),
  MultiEdit: (input, _, g) => edits(Array.isArray(input.edits) ? input.edits : [], g),
  Read: (_, text) => count(lines(text).length, "line"),
  Bash: (_, text) => {
    const all = lines(text);
    return all.length === 1 && all[0]!.length <= 40 ? all[0]! : all.length ? count(all.length, "line") : "";
  },
  Grep: (_, text) => {
    const files = /^Found (\d+) files?/.exec(text);
    if (files) return count(Number(files[1]), "file");
    return /^No (matches|files) found/.test(text) ? "no matches" : count(lines(text).length, "match", "matches");
  },
  Glob: (_, text) => (/^No files found/.test(text) ? "no files" : count(lines(text).length, "file")),
};

type Marks = { plus: string; minus: string };

/** Images speak for a result that has them. An empty result says nothing. */
export function summary(tool: string, input: unknown, text: string, g: Marks & { times: string }, images: Image[] = []): string {
  if (images.length > 1) return `${images.length} images`;
  if (images.length === 1) {
    const { width, height } = images[0]!;
    return width && height ? `image ${width}${g.times}${height}` : "image";
  }
  if (!text.trim()) return "";
  const make = SUMMARIES[tool];
  if (make) return make(typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {}, text, g);
  return lines(text)[0] ?? "";
}

function lines(text: string): string[] {
  return text.split("\n").filter((l) => l.trim());
}

function count(n: number, one: string, many = one + "s"): string {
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
