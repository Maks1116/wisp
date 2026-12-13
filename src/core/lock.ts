import { dlopen, FFIType } from "bun:ffi";
import { closeSync, ftruncateSync, openSync, readFileSync, writeSync } from "node:fs";

const LOCK_EX = 2;
const LOCK_NB = 4;

// Opened on first use, never at import: the same program runs on Windows as a client and a worker, where this library does not exist.
let libc: { symbols: { flock(fd: number, how: number): number } } | undefined;
function flock(fd: number, how: number): number {
  if (process.platform === "win32") throw new Error("a wisp core does not run on Windows yet: use wisp join to work through a core on another machine");
  libc ??= dlopen(process.platform === "darwin" ? "libSystem.B.dylib" : "libc.so.6", { flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 } });
  return libc.symbols.flock(fd, how);
}

/** Takes an exclusive `flock` on `path` for as long as this process lives, or until released. */
export function lockFile(path: string): { release(): void } | { heldBy: string } {
  const fd = openSync(path, "a+", 0o600);
  if (flock(fd, LOCK_EX | LOCK_NB) !== 0) {
    closeSync(fd);
    return { heldBy: readFileSync(path, "utf8").trim() || "another process" };
  }
  ftruncateSync(fd, 0);
  writeSync(fd, `pid ${process.pid}\n`);
  return { release: () => closeSync(fd) };
}
