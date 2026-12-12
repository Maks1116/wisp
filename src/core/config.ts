import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { relayUrlProblem } from "../wire/relay.ts";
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
  /** `[remote]`: the encrypted listener, off without `listen`. */
  remote: RemoteConfig;
  /** Values left out, by name, for the core log. */
  problems: string[];
};

/**
 * `listen` is `host:port`. `relay` is a relay's `wss://` address the core keeps a connection to.
 * `showEmail` lets remote devices see account emails.
 */
export type RemoteConfig = { listen?: string; relay?: string; showEmail?: boolean };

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
  const remote = readRemote(path, problems);
  return {
    ok: true,
    config: { defaults, profiles, switchOnLimit, ...(switchOrder ? { switchOrder } : {}), remote, problems: [...problems, ...more] },
  };
}

function readRemote(path: string, problems: string[]): RemoteConfig {
  if (!existsSync(path)) return {};
  const table = (Bun.TOML.parse(readFileSync(path, "utf8")) as Record<string, unknown>).remote;
  if (table === undefined) return {};
  if (typeof table !== "object" || table === null || Array.isArray(table)) {
    problems.push("remote should be a table");
    return {};
  }
  const remote: RemoteConfig = {};
  for (const [key, value] of Object.entries(table)) {
    const problem = remoteProblem(key, value);
    if (problem) problems.push(problem);
    else if (key === "listen") remote.listen = value as string;
    else if (key === "relay") remote.relay = value as string;
    else remote.showEmail = value as boolean;
  }
  return remote;
}

/** Why a `[remote]` value cannot be used, or undefined. */
export function remoteProblem(key: string, value: unknown): string | undefined {
  if (key === "listen") return typeof value === "string" && hostPort(value) ? undefined : "remote.listen should be host:port";
  if (key === "relay") return relayUrlProblem(value);
  if (key === "showEmail") return typeof value === "boolean" ? undefined : "remote.showEmail should be true or false";
  return `unknown key remote.${key}`;
}

/** `host:port` split, with `[::1]:port` for IPv6. Undefined when it is not one. */
export function hostPort(text: string): { host: string; port: number } | undefined {
  const m = /^(\[[0-9a-fA-F:.]+\]|[^:\s\[\]]+):(\d{1,5})$/.exec(text);
  const port = m ? Number(m[2]) : NaN;
  if (!m || port > 65535) return undefined;
  return { host: m[1]!.replace(/^\[|\]$/g, ""), port };
}
