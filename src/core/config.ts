import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AgentChoice } from "./driver.ts";
import { readProfiles, type ProfileSpec } from "./profiles.ts";

/** The file the faces read their settings from. The core reads its `[agent]` and `[profiles]` tables. */
export function configPath(env = process.env): string {
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "wisp", "config.toml");
}

/**
 * Model, effort, mode and profile for new sessions, from `[agent]`. Read at start and on each change. Anything
 * it cannot use is left out and named in `problems`, so the backend's own defaults apply instead.
 */
export function agentDefaults(path: string, allowBypass: boolean): { defaults: AgentChoice; problems: string[] } {
  const problems: string[] = [];
  const defaults: AgentChoice = {};
  if (!existsSync(path)) return { defaults, problems };
  let raw: unknown;
  try {
    raw = Bun.TOML.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { defaults, problems: [`${path} could not be read (${(error as Error).message})`] };
  }
  const table = (raw as Record<string, unknown>).agent;
  if (table === undefined) return { defaults, problems };
  if (typeof table !== "object" || table === null || Array.isArray(table)) return { defaults, problems: ["agent should be a table"] };
  for (const [key, value] of Object.entries(table)) {
    if (key === "switchOnLimit" || key === "switchOrder") continue; // read with the profiles
    if (key !== "model" && key !== "effort" && key !== "mode" && key !== "profile") problems.push(`unknown key agent.${key}`);
    else if (typeof value !== "string" || !value) problems.push(`agent.${key} should be a name`);
    else if (key === "mode" && value === "bypassPermissions" && !allowBypass) problems.push("agent.mode bypassPermissions needs --allow-bypass");
    else defaults[key] = value;
  }
  return { defaults, problems };
}

/** What the core takes from the config file: `[agent]` and `[profiles]`. */
export type CoreConfig = {
  defaults: AgentChoice;
  profiles: ProfileSpec[];
  switchOnLimit: boolean;
  switchOrder?: string[];
  /** Values left out, by name, for the core log. */
  problems: string[];
};

/**
 * Reads `[agent]` and `[profiles]`. A file that does not parse, as one half written, is not a
 * config: the caller keeps what it had. A missing file is the empty config.
 */
export function readConfig(path: string, allowBypass: boolean): { ok: true; config: CoreConfig } | { ok: false; problem: string } {
  if (existsSync(path)) {
    try {
      Bun.TOML.parse(readFileSync(path, "utf8"));
    } catch (error) {
      return { ok: false, problem: `${path} does not parse (${(error as Error).message})` };
    }
  }
  const { defaults, problems } = agentDefaults(path, allowBypass);
  const { profiles, switchOnLimit, switchOrder, problems: more } = readProfiles(path);
  if (defaults.profile && !profiles.some((p) => p.id === defaults.profile)) {
    problems.push(`agent.profile ${defaults.profile} is not a profile`);
    delete defaults.profile;
  }
  return { ok: true, config: { defaults, profiles, switchOnLimit, ...(switchOrder ? { switchOrder } : {}), problems: [...problems, ...more] } };
}
