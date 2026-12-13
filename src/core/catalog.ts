import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** What Claude Code's model catalog says about a model beyond the SDK's list (kb/model-catalog.md). */
export type CatalogMarks = { badge?: string; note?: string; program?: boolean };

/** Claude Code's own folder. */
export function claudeConfigDir(env: Record<string, string | undefined> = process.env): string {
  return env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), ".claude");
}

/** Marks by model id from `<config>/cache/model-catalog/`. Whatever is missing or unexpected gives none. */
export function readCatalog(configDir: string): Map<string, CatalogMarks> {
  const marks = new Map<string, CatalogMarks>();
  const folder = join(configDir, "cache", "model-catalog");
  const models = catalogModels(folder);
  const masked = maskedIds(folder);
  for (const model of models) {
    if (typeof model !== "object" || model === null || typeof model.id !== "string") continue;
    const badge = message(model.program_badge);
    const short = message(model.selector_badge);
    const mark: CatalogMarks = {};
    if (badge) mark.badge = badge;
    if (short && !(badge ?? "").startsWith(short)) mark.note = short;
    if (masked.has(model.id)) mark.program = true;
    if (Object.keys(mark).length) marks.set(model.id, mark);
  }
  return marks;
}

/** The newest full catalog (`*-cc.json`), else the newest badges file. */
function catalogModels(folder: string): Record<string, unknown>[] {
  const newest = (suffix: string, not?: string) =>
    files(folder)
      .filter((name) => name.endsWith(suffix) && !(not && name.endsWith(not)))
      .map((name) => ({ name, at: mtime(join(folder, name)) }))
      .sort((a, b) => b.at - a.at)[0]?.name;
  const name = newest("-cc.json", ".badges.json") ?? newest("-cc.badges.json");
  const doc = name && json(join(folder, name));
  const models = doc?.version === 2 ? doc.catalog?.config?.models : undefined;
  return Array.isArray(models) ? models : [];
}

function maskedIds(folder: string): Set<string> {
  const doc = json(join(folder, "masked-ids.json"));
  const ids = doc?.version === 1 && Array.isArray(doc.ids) ? doc.ids : [];
  return new Set(ids.filter((id: unknown) => typeof id === "string"));
}

function message(badge: unknown): string | undefined {
  const text = typeof badge === "object" && badge !== null ? (badge as { message?: unknown }).message : undefined;
  return typeof text === "string" && text ? text : undefined;
}

function files(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

function mtime(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

// biome-ignore lint/suspicious/noExplicitAny: an unknown file shape, probed field by field by the callers
function json(path: string): any {
  try {
    const doc = JSON.parse(readFileSync(path, "utf8"));
    return typeof doc === "object" && doc !== null ? doc : undefined;
  } catch {
    return undefined;
  }
}
