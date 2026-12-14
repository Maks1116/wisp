import { closeSync, lstatSync, openSync, readdirSync, readSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import type { FileListing } from "../protocol.ts";

/** The largest part one read brings: as base64 it fits a line with room to spare. */
export const PART_MAX = 1024 * 1024;

/** A folder of more files than this is refused: a zip of it travels better. */
export const MAX_FILES = 10_000;
const MAX_DEPTH = 64;

/** Why a file cannot be sent. Its message is what the agent reads. */
export class SendFailure extends Error {}

/**
 * What sending `path` sends, with each file's SHA-256 read now. A folder brings its plain files at
 * any depth: links and anything else are left out and counted, never followed. `path` is real.
 */
export async function listOutgoing(path: string): Promise<FileListing> {
  let st: ReturnType<typeof lstatSync>;
  try {
    st = lstatSync(path);
  } catch {
    throw new SendFailure(`${path} does not exist`);
  }
  const name = basename(path);
  if (st.isFile()) {
    return {
      name,
      kind: "file",
      files: [{ path: "", bytes: st.size, sha256: await hashOf(path) }],
      bytes: st.size,
      skipped: 0,
    };
  }
  if (!st.isDirectory()) throw new SendFailure(`${path} is neither a file nor a folder`);
  const found: { path: string; bytes: number }[] = [];
  let skipped = 0;
  const walk = (dir: string, rel: string, depth: number) => {
    if (depth > MAX_DEPTH) throw new SendFailure(`${path} goes deeper than ${MAX_DEPTH} folders`);
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const e of entries) {
      const at = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        walk(join(dir, e.name), at, depth + 1);
      } else if (e.isFile()) {
        if (found.length >= MAX_FILES)
          throw new SendFailure(`${path} holds more than ${MAX_FILES} files: send a zip of it`);
        found.push({ path: at, bytes: lstatSync(join(dir, e.name)).size });
      } else {
        skipped++;
      }
    }
  };
  walk(path, "", 0);
  const files = [];
  for (const f of found) files.push({ ...f, sha256: await hashOf(join(path, ...f.path.split("/"))) });
  return { name, kind: "folder", files, bytes: files.reduce((n, f) => n + f.bytes, 0), skipped };
}

/**
 * Up to `length` bytes of the file `rel` (`""` for `base` itself) from `offset`. Refused when a link
 * has taken the place of anything under `base` since it was listed.
 */
export function readPart(base: string, rel: string, offset: number, length: number): Uint8Array {
  const full = rel ? join(base, ...rel.split("/")) : base;
  if (rel.split("/").includes("..")) throw new SendFailure("a path inside what is sent cannot go up");
  let real: string;
  try {
    real = realpathSync(full);
  } catch {
    throw new SendFailure(`${full} is gone`);
  }
  const expected = rel ? join(realpathSync(base), ...rel.split("/")) : realpathSync(base);
  if (real !== expected || !lstatSync(full).isFile()) throw new SendFailure(`${full} is no longer a plain file`);
  const fd = openSync(full, "r");
  try {
    const buffer = new Uint8Array(length);
    const n = readSync(fd, buffer, 0, length, offset);
    return buffer.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

export async function hashOf(path: string): Promise<string> {
  const hasher = new Bun.CryptoHasher("sha256");
  for await (const chunk of Bun.file(path).stream()) hasher.update(chunk);
  return hasher.digest("hex");
}
