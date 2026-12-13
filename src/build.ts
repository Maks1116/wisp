// Shared by the core and its clients, like protocol.ts: which code is running.
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** What a core runs: a change to any of these is a different build. Faces are left out on purpose. */
const SOURCES = ["src/core/**/*.ts", "src/wire/**/*.ts", "src/protocol.ts", "src/config-edit.ts", "src/durable.ts", "src/build.ts", "src/main.ts", "package.json", "bun.lock"];

/** A short hash over the core's sources in the checkout at `root`. */
export function buildIdOf(root: string): string {
  const hash = new Bun.CryptoHasher("sha256");
  const paths = new Set(SOURCES.flatMap((pattern) => [...new Bun.Glob(pattern).scanSync({ cwd: root })]));
  for (const path of [...paths].sort()) {
    hash.update(`${path}\0`);
    hash.update(readFileSync(join(root, path)));
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 12);
}

declare const WISP_BUILD_ID: string | undefined;

let mine: string | undefined;

/** The build of the code this process is running, computed once. */
export function buildId(): string {
  // A compiled program has no checkout to read: its build is written in when it is compiled (tools/build-windows.ts).
  if (typeof WISP_BUILD_ID === "string") return WISP_BUILD_ID;
  return (mine ??= buildIdOf(join(import.meta.dir, "..")));
}
