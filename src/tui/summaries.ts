/**
 * The short text after a finished tool call, by tool name. A tool not listed gets its result's
 * first line; the view caps whatever comes back.
 */
const SUMMARIES: Record<string, (input: Record<string, unknown>, text: string) => string> = {
  Write: () => "",
  Edit: (input) => edits([input]),
  MultiEdit: (input) => edits(Array.isArray(input.edits) ? input.edits : []),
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

export function summary(tool: string, input: unknown, text: string): string {
  const make = SUMMARIES[tool];
  if (make) return make(typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {}, text);
  return lines(text)[0] ?? "";
}

function lines(text: string): string[] {
  return text.split("\n").filter((l) => l.trim());
}

function count(n: number, one: string, many = one + "s"): string {
  return `${n} ${n === 1 ? one : many}`;
}

function edits(list: unknown[]): string {
  let added = 0;
  let removed = 0;
  for (const e of list) {
    const { old_string, new_string } = (e ?? {}) as Record<string, unknown>;
    if (typeof old_string !== "string" || typeof new_string !== "string") return "";
    removed += old_string ? old_string.split("\n").length : 0;
    added += new_string ? new_string.split("\n").length : 0;
  }
  return `+${added} −${removed}`;
}
