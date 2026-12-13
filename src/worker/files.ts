import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { WorkChange } from "../protocol.ts";
import { changeOf, linesOf } from "./diff.ts";
import { capped, confine, folderNameProblem, WorkFailure } from "./paths.ts";

const FILE_MAX = 10 * 1024 * 1024;
const LINE_MAX = 2000;

type Where = { root: string; cwd: string };
export type Done = { text: string; change?: WorkChange };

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
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new WorkFailure(`${name} must be a whole number`);
  }
  return value;
};

/** New text written into a CRLF file gets the same endings. */
const crlf = (content: string) => content.includes("\r\n");
const withCrlf = (text: string) => text.replace(/\r?\n/g, "\r\n");

/** Lines numbered as `cat -n` numbers them, from `offset` (1 based), at most `limit`. */
export function read(at: Where, input: Record<string, unknown>): Done {
  const path = confine(at.root, at.cwd, input.file_path);
  const lines = linesOf(text(path, String(input.file_path)));
  if (lines.length === 0) return { text: "(the file is empty)" };
  const from = Math.max(int(input.offset, "offset") ?? 1, 1);
  const count = int(input.limit, "limit") ?? 2000;
  const cut = (line: string) => (line.length > LINE_MAX ? `${line.slice(0, LINE_MAX)}...` : line);
  const shown = lines
    .slice(from - 1, from - 1 + count)
    .map((line, i) => `${String(from + i).padStart(6)}\t${cut(line)}`);
  if (shown.length === 0) return { text: `(the file has ${lines.length} lines, none from ${from})` };
  return { text: capped(shown.join("\n")) };
}

export function write(at: Where, input: Record<string, unknown>): Done {
  const path = confine(at.root, at.cwd, input.file_path);
  if (typeof input.content !== "string") throw new WorkFailure("content must be text");
  const before = existsSync(path) ? text(path, String(input.file_path)) : undefined;
  const keepCrlf = before !== undefined && crlf(before) && !input.content.includes("\r\n");
  const content = keepCrlf ? withCrlf(input.content) : input.content;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  const change = changeOf(path, before, content);
  const verb = before === undefined ? "Created" : "Wrote";
  return { text: `${verb} ${input.file_path}.`, ...(change ? { change } : {}) };
}

/** As the built-in Edit does. In a CRLF file both strings get CRLF, so the model's plain newlines still match. */
export function edit(at: Where, input: Record<string, unknown>): Done {
  const path = confine(at.root, at.cwd, input.file_path);
  if (typeof input.old_string !== "string" || typeof input.new_string !== "string") {
    throw new WorkFailure("old_string and new_string must be text");
  }
  let before: string = input.old_string;
  let after: string = input.new_string;
  if (before === after) throw new WorkFailure("old_string and new_string are the same: nothing to change");
  if (before === "") throw new WorkFailure("old_string is empty: use write for a new file");
  const content = text(path, String(input.file_path));
  if (crlf(content) && !before.includes("\r\n")) {
    before = withCrlf(before);
    after = withCrlf(after);
  }
  const [old, now] = [before, after];
  const found = content.split(old).length - 1;
  if (found === 0) {
    throw new WorkFailure(
      `old_string was not found in ${input.file_path}. Read the file again and copy the text exactly, indentation included.`,
    );
  }
  if (found > 1 && input.replace_all !== true) {
    throw new WorkFailure(
      `old_string occurs ${found} times in ${input.file_path}: give more of the text around it, or set replace_all`,
    );
  }
  const next = input.replace_all === true ? content.split(old).join(now) : content.replace(old, () => now);
  writeFileSync(path, next);
  const change = changeOf(path, content, next);
  return {
    text: `Edited ${input.file_path}: ${found === 1 ? "one place" : `${found} places`}.`,
    ...(change ? { change } : {}),
  };
}

/** A person's new folder `name` inside the call's folder, with the folders between. Its real path. */
export function makeFolder(at: Where, input: Record<string, unknown>): string {
  const problem = folderNameProblem(input.name);
  if (problem) throw new WorkFailure(problem);
  const name = input.name as string;
  const path = confine(at.root, at.cwd, name);
  if (existsSync(path) && !statSync(path).isDirectory()) throw new WorkFailure(`${name} is a file`);
  mkdirSync(path, { recursive: true });
  // Again once it exists: a link made meanwhile must not lead out.
  return confine(at.root, at.cwd, name);
}
