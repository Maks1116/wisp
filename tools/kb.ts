import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { check, find, list, why, type Context, type Result } from "./kb/commands.ts";

export function findRoot(from: string): string | undefined {
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    if (existsSync(join(dir, "kb")) && existsSync(join(dir, "package.json"))) return dir;
    if (dirname(dir) === dir) return undefined;
  }
}

export async function run(args: string[], ctx: Context): Promise<Result> {
  const [command, ...rest] = args;
  switch (command) {
    case "why":
      return why(ctx, rest[0]);
    case "find":
      return find(ctx, rest);
    case "check":
      return check(ctx);
    case "list":
      return list(ctx);
    default:
      return { out: "", err: "usage: bun kb why <file>[:<line>] | find <words...> | check | list", code: 1 };
  }
}

if (import.meta.main) {
  const root = findRoot(process.cwd());
  if (!root) {
    console.error("kb: no folder with kb/ and package.json above here");
    process.exit(1);
  }
  const result = await run(process.argv.slice(2), {
    root,
    cwd: process.cwd(),
    color: process.stdout.isTTY === true && !process.env.NO_COLOR,
  });
  if (result.out) console.log(result.out);
  if (result.err) console.error(result.err);
  process.exit(result.code);
}
