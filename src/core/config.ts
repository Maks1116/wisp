import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AgentChoice } from "./driver.ts";

/** The file the faces read their settings from. The core reads only its `[agent]` table. */
export function configPath(env = process.env): string {
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "wisp", "config.toml");
}

/**
 * Model, effort, mode and profile for new sessions, from `[agent]`. Read once when the core starts. Anything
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
