import { readdir } from "node:fs/promises";
import { join } from "node:path";

export type Entry = {
  id: string;
  title: string;
  date: string;
  anchors: string[];
  body: string;
  problems: string[];
};

export const maxBodyLines = 15;

export async function loadEntries(root: string): Promise<Entry[]> {
  const names = (await readdir(join(root, "kb"))).filter((n) => n.endsWith(".md") && n !== "ideas.md");
  const entries = await Promise.all(
    names.sort().map(async (n) => parseEntry(n.slice(0, -3), await Bun.file(join(root, "kb", n)).text())),
  );
  return entries;
}

export function parseEntry(id: string, text: string): Entry {
  const entry: Entry = { id, title: "", date: "", anchors: [], body: "", problems: [] };
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text.replace(/\r\n/g, "\n"));
  if (!match) {
    entry.problems.push("no frontmatter");
    return entry;
  }
  const rest = match[2]!.replace(/^\n+|\s+$/g, "");
  readFrontmatter(entry, match[1]!);
  readBody(entry, rest);
  return entry;
}

function readFrontmatter(entry: Entry, text: string) {
  let data: unknown;
  try {
    data = Bun.YAML.parse(text);
  } catch (e) {
    entry.problems.push(`frontmatter does not parse: ${(e as Error).message}`);
    return;
  }
  const { anchors, date } = (data ?? {}) as { anchors?: unknown; date?: unknown };
  if (Array.isArray(anchors) && anchors.length > 0 && anchors.every((a) => typeof a === "string")) {
    entry.anchors = anchors;
  } else {
    entry.problems.push("anchors must be a non-empty list of strings");
  }
  if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    entry.date = date;
  } else {
    entry.problems.push("date must be YYYY-MM-DD");
  }
}

function readBody(entry: Entry, rest: string) {
  const lines = rest.split("\n");
  const titles: number[] = [];
  let fenced = false;
  lines.forEach((line, i) => {
    if (line.startsWith("```")) {
      fenced = !fenced;
    } else if (!fenced && line.startsWith("# ")) {
      titles.push(i);
    }
  });
  if (titles.length !== 1) entry.problems.push(`expected exactly one "# " title, found ${titles.length}`);
  if (titles.length > 0) entry.title = lines[titles[0]!]!.slice(2).trim();
  if (lines.length > maxBodyLines) {
    entry.problems.push(`body is ${lines.length} lines, at most ${maxBodyLines}`);
  }
  entry.body = lines
    .filter((_, i) => i !== titles[0])
    .join("\n")
    .trim();
}

export function splitAnchor(anchor: string): { file: string; name?: string } {
  const hash = anchor.indexOf("#");
  return hash < 0 ? { file: anchor } : { file: anchor.slice(0, hash), name: anchor.slice(hash + 1) };
}
