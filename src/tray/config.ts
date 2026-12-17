import { existsSync, readFileSync } from "node:fs";

export type TrayConfig = { tray: boolean; terminal?: string; yolo: boolean; problems: string[] };

/** The `[core]` keys, for the UI's check of the file. */
export const CORE_KEYS = ["tray", "terminal", "yolo"];

/** `[core] tray` (default true), `[core] terminal` and `[core] yolo` (default false), checked: a wrong value is named and left at its default. */
export function readTrayConfig(path: string): TrayConfig {
  const out: TrayConfig = { tray: true, yolo: false, problems: [] };
  let table: Record<string, unknown> = {};
  try {
    if (existsSync(path)) {
      const parsed = Bun.TOML.parse(readFileSync(path, "utf8")) as { core?: Record<string, unknown> };
      table = parsed.core ?? {};
    }
  } catch {
    return out;
  }
  for (const [key, value] of Object.entries(table)) {
    if (key === "tray") {
      if (typeof value === "boolean") out.tray = value;
      else out.problems.push("core.tray should be true or false");
    } else if (key === "yolo") {
      if (typeof value === "boolean") out.yolo = value;
      else out.problems.push("core.yolo should be true or false");
    } else if (key === "terminal") {
      if (typeof value === "string" && value.trim()) out.terminal = value.trim();
      else out.problems.push("core.terminal should be a program name or path");
    } else {
      out.problems.push(`unknown key core.${key}`);
    }
  }
  return out;
}
