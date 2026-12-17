// CHANGELOG.md, built into every wisp, and which of its sections this device has seen.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// @ts-expect-error: a text import, which TypeScript has no declaration for.
import text from "../../CHANGELOG.md" with { type: "text" };

export type Section = { date: string; lines: string[] };

export const CHANGELOG: string = text;

/** The `## date` sections and their `- ` lines as plain text, newest first as the file keeps them. */
export function sections(markdown: string = CHANGELOG): Section[] {
  const out: Section[] = [];
  for (const line of markdown.split("\n")) {
    const head = /^##\s+(\S+)/.exec(line);
    if (head) out.push({ date: head[1]!, lines: [] });
    else if (line.startsWith("- ") && out.length) out.at(-1)!.lines.push(line.slice(2).replaceAll("`", "").trim());
  }
  return out;
}

const seenFile = (folder: string) => join(folder, "changelog-seen");

/** The newest section the person has seen here, or undefined before the first launch. */
export function seenSection(folder: string): string | undefined {
  try {
    return readFileSync(seenFile(folder), "utf8").trim() || undefined;
  } catch {
    return undefined;
  }
}

export function markSeen(folder: string, date: string) {
  try {
    if (!existsSync(folder)) mkdirSync(folder, { recursive: true });
    writeFileSync(seenFile(folder), `${date}\n`);
  } catch {
    // A folder that cannot be written shows the same news again next time.
  }
}

/** Sections newer than `seen`. Nothing before the first launch: a new person has no news. */
export function unseen(all: Section[], seen: string | undefined): Section[] {
  if (seen === undefined) return [];
  return all.filter((s) => s.date > seen);
}
