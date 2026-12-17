import { existsSync, type FSWatcher, readFileSync, watch } from "node:fs";
import { basename, dirname, join, relative, win32 } from "node:path";
import { clientFolder } from "../client/identity.ts";
import {
  type Action,
  DEFAULTS,
  type Glyphs,
  type Layout,
  type MenuTarget,
  SEGMENTS,
  type Strings,
} from "./defaults.ts";
import { parseChord } from "./keys.ts";

export type Settings = {
  colors: Record<string, string>;
  glyphs: Glyphs;
  strings: Strings;
  layout: Layout;
  menu: Record<MenuTarget, Action[]>;
  keys: Record<Action, string[]>;
  /** Normalised chord to the actions bound to it, in table order. */
  bindings: Map<string, Action[]>;
};

/** The UI's settings file, in the folder the client keeps the rest: `%APPDATA%\\wisp` on Windows. */
export function configPath(
  env: Record<string, string | undefined> = process.env,
  platform: string = process.platform,
): string {
  return (platform === "win32" ? win32.join : join)(clientFolder(env, platform), "config.toml");
}

const COLOR = /^#[0-9a-fA-F]{6}$/;
const ROOT_KEYS = ["theme", "layout", "keys", "menu", "agent", "profiles", "remote", "files", "core", "update", "mcp"];

function color(v: unknown): unknown {
  if (typeof v === "string" && (COLOR.test(v) || v === "none" || v === "default")) return v.toLowerCase();
  return undefined;
}

function glyph(v: unknown, d: unknown): unknown {
  if (!Array.isArray(d)) return typeof v === "string" ? v : undefined;
  return Array.isArray(v) && v.length && v.every((s) => typeof s === "string") ? v : undefined;
}

function layoutValue(v: unknown, d: unknown, k: string): unknown {
  if (k === "sidebar") return v === "left" || v === "right" ? v : undefined;
  if (k === "statusSpan") return v === "main" || v === "full" ? v : undefined;
  if (k === "accountLabel") return v === "auto" || v === "always" || v === "never" ? v : undefined;
  if (k === "status" || k === "statusPriority") {
    return Array.isArray(v) && v.every((s) => (SEGMENTS as readonly unknown[]).includes(s)) ? v : undefined;
  }
  if (k === "limits") return Array.isArray(v) && v.every((s) => typeof s === "string") ? v : undefined;
  if (k === "limitLabels" || k === "modeRoles") {
    const strings =
      typeof v === "object" && v !== null && !Array.isArray(v) && Object.values(v).every((s) => typeof s === "string");
    return strings ? { ...(d as object), ...v } : undefined;
  }
  if (typeof d === "number") return Number.isInteger(v) && (v as number) >= 0 ? v : undefined;
  return typeof v === typeof d ? v : undefined;
}

function chords(v: unknown): unknown {
  let list: unknown[] | undefined;
  if (typeof v === "string") list = [v];
  else if (Array.isArray(v)) list = v;
  if (!list?.every((c) => typeof c === "string")) return undefined;
  const parsed = list.map((c) => parseChord(c as string));
  return parsed.every((c) => c !== undefined) ? parsed : undefined;
}

/** Settings from parsed TOML over the defaults. Anything wrong is named in `problems` and left at its default. */
export function resolve(raw: unknown): { settings: Settings; problems: string[] } {
  const problems: string[] = [];
  const root = table(raw, "", problems);
  for (const k of Object.keys(root)) {
    if (!ROOT_KEYS.includes(k)) problems.push(`unknown key ${k}`);
  }
  const theme = table(root.theme, "theme", problems);
  for (const k of Object.keys(theme)) {
    if (k !== "colors" && k !== "glyphs" && k !== "strings") problems.push(`unknown key theme.${k}`);
  }

  const colors = merge(
    DEFAULTS.theme.colors,
    table(theme.colors, "theme.colors", problems),
    "theme.colors",
    problems,
    color,
  );
  const glyphs = merge(
    DEFAULTS.theme.glyphs,
    table(theme.glyphs, "theme.glyphs", problems),
    "theme.glyphs",
    problems,
    glyph,
  ) as Glyphs;
  const strings = merge(
    DEFAULTS.theme.strings,
    table(theme.strings, "theme.strings", problems),
    "theme.strings",
    problems,
    (v) => (typeof v === "string" ? v : undefined),
  );
  const layout = merge(
    DEFAULTS.layout,
    table(root.layout, "layout", problems),
    "layout",
    problems,
    layoutValue,
  ) as Layout;
  const keys = merge(DEFAULTS.keys, table(root.keys, "keys", problems), "keys", problems, chords) as Record<
    Action,
    string[]
  >;

  const menu = merge(DEFAULTS.menu, table(root.menu, "menu", problems), "menu", problems, (v) =>
    Array.isArray(v) && v.every((a) => typeof a === "string" && a in DEFAULTS.keys) ? v : undefined,
  ) as Record<MenuTarget, Action[]>;
  const bindings = new Map<string, Action[]>();
  for (const [action, bound] of Object.entries(keys) as [Action, string[]][]) {
    for (const c of bound) bindings.set(c, [...(bindings.get(c) ?? []), action]);
  }
  return { settings: { colors, glyphs, strings, layout, menu, keys, bindings }, problems };
}

function table(value: unknown, path: string, problems: string[]): Record<string, unknown> {
  if (value === undefined) return {};
  if (typeof value === "object" && value !== null && !Array.isArray(value)) return value as Record<string, unknown>;
  problems.push(`${path} should be a table`);
  return {};
}

function merge<T extends Record<string, unknown>>(
  defaults: T,
  over: Record<string, unknown>,
  path: string,
  problems: string[],
  check: (value: unknown, def: unknown, key: string) => unknown,
): T {
  const out: Record<string, unknown> = { ...defaults };
  for (const [k, v] of Object.entries(over)) {
    if (!(k in defaults)) {
      problems.push(`unknown key ${path}.${k}`);
      continue;
    }
    const ok = check(v, defaults[k], k);
    if (ok === undefined) problems.push(`bad value for ${path}.${k}: ${JSON.stringify(v)}`);
    else out[k] = ok;
  }
  return out as T;
}

/** Reads the file. A missing one is the defaults, a broken one is the defaults and a problem. */
export function load(path = configPath()): { settings: Settings; problems: string[] } {
  if (!existsSync(path)) return resolve({});
  let raw: unknown;
  try {
    raw = Bun.TOML.parse(readFileSync(path, "utf8"));
  } catch (error) {
    const { settings } = resolve({});
    return { settings, problems: [`${path} could not be read (${(error as Error).message}), so the defaults apply`] };
  }
  return resolve(raw);
}

/** Calls back whenever the file is written, created or replaced, watching the nearest folder that exists. */
export function watchConfig(path: string, onChange: () => void): () => void {
  let watcher: FSWatcher | undefined;
  let timer: Timer | undefined;
  let stopped = false;
  const changed = () => {
    clearTimeout(timer);
    timer = setTimeout(onChange, 50);
  };
  const arm = () => {
    watcher?.close();
    if (stopped) return;
    let dir = dirname(path);
    while (!existsSync(dir) && dirname(dir) !== dir) dir = dirname(dir);
    const target = dir === dirname(path);
    watcher = watch(dir, (_, name) => {
      if (target) {
        if (!name || name === basename(path)) changed();
        return;
      }
      if (existsSync(join(dir, relative(dir, path).split("/")[0]!))) {
        arm();
        if (existsSync(path)) changed();
      }
    });
  };
  arm();
  return () => {
    stopped = true;
    clearTimeout(timer);
    watcher?.close();
  };
}

export function defaultsToml(): string {
  const value = (v: unknown): string => {
    if (Array.isArray(v)) return `[${v.map(value).join(", ")}]`;
    if (typeof v === "string") return JSON.stringify(v);
    if (typeof v === "object" && v !== null) {
      const pairs = Object.entries(v).map(([k, x]) => `${k} = ${value(x)}`);
      return `{ ${pairs.join(", ")} }`;
    }
    return String(v);
  };
  const section = (name: string, t: Record<string, unknown>) => {
    const lines = Object.entries(t).map(([k, v]) => `${k} = ${value(v)}`);
    return `[${name}]\n${lines.join("\n")}\n`;
  };
  return [
    "# wisp ui settings. Every key is optional. A key left out keeps this default.",
    '# Colours are "#rrggbb", or "none"/"default" for the terminal\'s own.',
    "",
    section("theme.colors", DEFAULTS.theme.colors),
    section("theme.glyphs", DEFAULTS.theme.glyphs),
    section("theme.strings", DEFAULTS.theme.strings),
    section("layout", DEFAULTS.layout),
    section("keys", DEFAULTS.keys),
    section("menu", DEFAULTS.menu),
    "# Read by the core, not the UI: the model, effort and mode new sessions start with.",
    "# [agent]",
    '# model = "sonnet"',
    '# effort = "high"',
    '# mode = "default"',
    "",
  ].join("\n");
}
