import {
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { dirname } from "node:path";

/** A fresh 0600 temp file beside `path` holding `text`, on disk before this returns. */
function written(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.tmp`;
  if (existsSync(temp)) unlinkSync(temp);
  const fd = openSync(temp, "wx", 0o600);
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return temp;
}

function syncFolder(path: string) {
  // Windows cannot open a folder to flush it.
  if (process.platform === "win32") return;
  const dir = openSync(dirname(path), "r");
  try {
    fsyncSync(dir);
  } finally {
    closeSync(dir);
  }
}

/** Replaces `path` with `text` so that a crash leaves the old file or the new one, never a part. Mode 0600. */
export function replaceFile(path: string, text: string) {
  renameSync(written(path, text), path);
  syncFolder(path);
}

/** Creates `path` with `text` the same way, and throws if it already exists rather than replace it. */
export function createFile(path: string, text: string) {
  const temp = written(path, text);
  try {
    linkSync(temp, path);
  } finally {
    unlinkSync(temp);
  }
  syncFolder(path);
}
