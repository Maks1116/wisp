import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dir, "..");
const SCANNED = ["src", "kb", "tools", "CLAUDE.md"];
const MARKS = /[\u2014\u00b7\u2022]/;
/** Lines allowed to hold a mark: the rule's own examples. */
const ALLOWED = [{ file: "CLAUDE.md", line: /^- No Unicode dots \(`\u00b7`, `\u2022`\)/ }];
/** Files whose string literals are interface text, checked for a semicolon joining sentences. */
const STRINGS = ["src/tui/defaults.ts", "src/main.ts"];

function files(path: string): string[] {
  if (!existsSync(path)) return [];
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).flatMap((name) => files(join(path, name)));
}

/** Breaks of the writing rules a machine can see, as `file:line: what`. */
export function check(root = ROOT): string[] {
  const problems: string[] = [];
  for (const file of SCANNED.flatMap((p) => files(join(root, p)))) {
    const name = relative(root, file);
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, i) => {
        const mark = MARKS.exec(line);
        if (mark && !ALLOWED.some((a) => a.file === name && a.line.test(line))) {
          problems.push(`${name}:${i + 1}: "${mark[0]}"`);
        }
      });
  }
  for (const name of STRINGS.filter((n) => existsSync(join(root, n)))) {
    readFileSync(join(root, name), "utf8")
      .split("\n")
      .forEach((line, i) => {
        for (const literal of line.match(/"[^"]*"|`[^`]*`/g) ?? []) {
          if (/; [a-z]/.test(literal)) problems.push(`${name}:${i + 1}: semicolon joining sentences in ${literal}`);
        }
      });
  }
  return problems;
}

if (import.meta.main) {
  const problems = check();
  for (const p of problems) console.log(p);
  process.exit(problems.length ? 1 : 0);
}
