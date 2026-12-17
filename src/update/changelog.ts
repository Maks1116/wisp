// CHANGELOG.md, built into every wisp, and which of its sections this device has seen.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// @ts-expect-error: a text import, which TypeScript has no declaration for.
import text from "../../CHANGELOG.md" with { type: "text" };

/** `## Unreleased`, or `## 2026.12.0 (2026-12-17)`: `head` is the version, `date` the day it was released. */
export type Section = { head: string; date?: string; lines: string[] };

export const UNRELEASED = "Unreleased";

export const CHANGELOG: string = text;

/** The `## ` sections and their `- ` lines as plain text, newest first as the file keeps them. */
export function sections(markdown: string = CHANGELOG): Section[] {
  const out: Section[] = [];
  for (const line of markdown.split("\n")) {
    const head = /^##\s+(\S+)(?:\s+\((\d{4}-\d{2}-\d{2})\))?/.exec(line);
    if (head) out.push({ head: head[1]!, ...(head[2] ? { date: head[2] } : {}), lines: [] });
    else if (line.startsWith("- ") && out.length) out.at(-1)!.lines.push(line.slice(2).replaceAll("`", "").trim());
  }
  return out;
}

const seenFile = (folder: string) => join(folder, "changelog-seen");

/**
 * The lines the person has seen here, or undefined before the first launch. Kept by text, so a line
 * seen under Unreleased stays seen once a release takes it.
 */
export function seenLines(folder: string): Set<string> | undefined {
  let text: string;
  try {
    text = readFileSync(seenFile(folder), "utf8");
  } catch {
    return undefined;
  }
  try {
    const lines = JSON.parse(text) as unknown;
    if (Array.isArray(lines)) return new Set(lines.filter((l) => typeof l === "string"));
  } catch {
    // A file from the dated changelog: that person has seen everything so far.
  }
  return new Set(sections().flatMap((s) => s.lines));
}

export function markSeen(folder: string, all: Section[]) {
  try {
    if (!existsSync(folder)) mkdirSync(folder, { recursive: true });
    writeFileSync(seenFile(folder), `${JSON.stringify(all.flatMap((s) => s.lines))}\n`);
  } catch {
    // A folder that cannot be written shows the same news again next time.
  }
}

/** Each section's lines not yet seen, sections left empty dropped. Nothing before the first launch. */
export function unseen(all: Section[], seen: Set<string> | undefined): Section[] {
  if (seen === undefined) return [];
  return all.map((s) => ({ ...s, lines: s.lines.filter((l) => !seen.has(l)) })).filter((s) => s.lines.length);
}

/** A section's heading as the changelog panel shows it. */
export function headLine(s: Section): string {
  return s.date ? `${s.head}  ${s.date}` : s.head;
}
