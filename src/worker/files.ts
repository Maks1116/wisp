import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { capped, confine, WorkFailure } from "./paths.ts";

/** A file larger than this is not read or edited whole. */
const FILE_MAX = 10 * 1024 * 1024;
/** A line longer than this is cut when read. */
const LINE_MAX = 2000;

type Where = { root: string; cwd: string };

function text(path: string, asked: string): string {
  let size: number;
  try {
    const stat = statSync(path);
    if (stat.isDirectory()) throw new WorkFailure(`${asked} is a folder: use glob to list it`);
    size = stat.size;
  } catch (error) {
    if (error instanceof WorkFailure) throw error;
    throw new WorkFailure(`${asked} does not exist`);
  }
  if (size > FILE_MAX) throw new WorkFailure(`${asked} is ${size} bytes, over the ${FILE_MAX} a tool reads`);
  return readFileSync(path, "utf8");
}

const int = (value: unknown, name: string): number | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) throw new WorkFailure(`${name} must be a whole number`);
  return value;
};

/** Lines numbered from 1 as `cat -n` numbers them, from `offset` (1 based), at most `limit`. */
export function read(at: Where, input: Record<string, unknown>): string {
  const path = confine(at.root, at.cwd, input.file_path);
  const lines = text(path, String(input.file_path)).split("\n");
  if (lines.at(-1) === "") lines.pop();
  if (lines.length === 0) return "(the file is empty)";
  const from = Math.max(int(input.offset, "offset") ?? 1, 1);
  const count = int(input.limit, "limit") ?? 2000;
  const shown = lines.slice(from - 1, from - 1 + count).map((line, i) => `${String(from + i).padStart(6)}\t${line.length > LINE_MAX ? `${line.slice(0, LINE_MAX)}...` : line}`);
  if (shown.length === 0) return `(the file has ${lines.length} lines, none from ${from})`;
  return capped(shown.join("\n"));
}

/** Writes the whole file, making its folders. */
export function write(at: Where, input: Record<string, unknown>): string {
  const path = confine(at.root, at.cwd, input.file_path);
  if (typeof input.content !== "string") throw new WorkFailure("content must be text");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, input.content);
  return `Wrote ${input.content.length} characters to ${input.file_path}.`;
}

/**
 * Replaces `old_string` with `new_string`, as the built-in Edit does: the old text must be there,
 * once unless `replace_all`, and differ from the new.
 */
export function edit(at: Where, input: Record<string, unknown>): string {
  const path = confine(at.root, at.cwd, input.file_path);
  const { old_string: before, new_string: after } = input;
  if (typeof before !== "string" || typeof after !== "string") throw new WorkFailure("old_string and new_string must be text");
  if (before === after) throw new WorkFailure("old_string and new_string are the same: nothing to change");
  if (before === "") throw new WorkFailure("old_string is empty: use write for a new file");
  const content = text(path, String(input.file_path));
  const found = content.split(before).length - 1;
  if (found === 0) throw new WorkFailure(`old_string was not found in ${input.file_path}`);
  if (found > 1 && input.replace_all !== true) throw new WorkFailure(`old_string occurs ${found} times in ${input.file_path}: give more of the text around it, or set replace_all`);
  writeFileSync(path, input.replace_all === true ? content.split(before).join(after) : content.replace(before, () => after));
  return `Edited ${input.file_path}: ${found === 1 ? "one place" : `${found} places`}.`;
}
