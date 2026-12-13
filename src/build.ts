import { readFileSync } from "node:fs";
import { join } from "node:path";

/** What a core runs. Faces are left out so a UI change does not make the core look stale. */
const SOURCES = [
  "src/core/**/*.ts",
  "src/wire/**/*.ts",
  "src/protocol.ts",
  "src/config-edit.ts",
  "src/durable.ts",
  "src/build.ts",
  "src/main.ts",
  "package.json",
  "bun.lock",
];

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
  // A compiled program has no checkout: tools/build-windows.ts writes its build in.
  if (typeof WISP_BUILD_ID === "string") return WISP_BUILD_ID;
  mine ??= buildIdOf(join(import.meta.dir, ".."));
  return mine;
}
