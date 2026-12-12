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
    if (key === "limitsEvery") {
      const problem = limitsEveryProblem(value); // read by readConfig
      if (problem) problems.push(problem);
      continue;
    }
    if (key === "subagentSummaries") {
      if (typeof value !== "boolean") problems.push("agent.subagentSummaries should be true or false"); // read by promptAppend
      continue;
    }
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
  /** `[agent] limitsEvery`: minutes between asks for every profile's limits, 0 for none. */
  limitsEvery: number;
  /** `[remote]`: the encrypted listener, off without `listen`. */
  remote: RemoteConfig;
  /** Values left out, by name, for the core log. */
  problems: string[];
};

/**
 * `listen` is `host:port`. `relay` is a relay's `wss://` address the core keeps a connection to.
 * `showEmail` lets remote devices see account emails.
 */
export type RemoteConfig = {
  listen?: string;
  relay?: string;
  showEmail?: boolean;
  /** The https address push services may contact, when there is no relay. Never an email. */
  pushContact?: string;
  /** Push service hosts to allow beyond the built-in list, as `push.example.org` or `.example.org`. */
  pushHosts?: string[];
  /** False sends "a session" in a push instead of the session's title. */
  pushTitles?: boolean;
};

/** The `[remote]` keys, for checks and unsetting. */
export const REMOTE_KEYS = ["listen", "relay", "showEmail", "pushContact", "pushHosts", "pushTitles"];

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
    config: { defaults, profiles, switchOnLimit, limitsEvery: readLimitsEvery(path), ...(switchOrder ? { switchOrder } : {}), remote, problems: [...problems, ...more] },
  };
}

export const LIMITS_EVERY = 10;

/** Why `[agent] limitsEvery` cannot be used: a whole number of minutes, 0 for off, else at least 1. */
export function limitsEveryProblem(value: unknown): string | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 24 * 60 ? undefined : "agent.limitsEvery should be a whole number of minutes, 0 to turn it off";
}

/** `[agent] limitsEvery`, or the default when it is missing or cannot be used (agentDefaults names why). */
function readLimitsEvery(path: string): number {
  if (!existsSync(path)) return LIMITS_EVERY;
  const value = ((Bun.TOML.parse(readFileSync(path, "utf8")) as { agent?: { limitsEvery?: unknown } }).agent ?? {}).limitsEvery;
  return limitsEveryProblem(value) ? LIMITS_EVERY : (value as number);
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
    else if (key === "pushContact") remote.pushContact = value as string;
    else if (key === "pushHosts") remote.pushHosts = (value as string[]).map((h) => h.toLowerCase());
    else if (key === "pushTitles") remote.pushTitles = value as boolean;
    else remote.showEmail = value as boolean;
  }
  return remote;
}

/**
 * Push services may contact whoever sends pushes through the token's `sub`. It must be an https
 * address: an email there would hand the owner's address to every push service.
 */
function pushContactProblem(value: unknown): string | undefined {
  const bad = "remote.pushContact should be an https:// address of yours, never an email";
  if (typeof value !== "string") return bad;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !value.includes("@") ? undefined : bad;
  } catch {
    return bad;
  }
}

/** Why a `[remote]` value cannot be used, or undefined. */
export function remoteProblem(key: string, value: unknown): string | undefined {
  if (key === "listen") return typeof value === "string" && hostPort(value) ? undefined : "remote.listen should be host:port";
  if (key === "relay") return relayUrlProblem(value);
  if (key === "showEmail") return typeof value === "boolean" ? undefined : "remote.showEmail should be true or false";
  if (key === "pushTitles") return typeof value === "boolean" ? undefined : "remote.pushTitles should be true or false";
  if (key === "pushContact") return pushContactProblem(value);
  if (key === "pushHosts")
    // Names only: an address, or a name all of digits, could point the core at any machine.
    return Array.isArray(value) && value.every((h) => typeof h === "string" && /^\.?[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(h) && /[a-z]/i.test(h.split(".").at(-1)!))
      ? undefined
      : "remote.pushHosts should list host names, as push.example.org or .example.org";
  return `unknown key remote.${key}`;
}

/** `host:port` split, with `[::1]:port` for IPv6. Undefined when it is not one. */
export function hostPort(text: string): { host: string; port: number } | undefined {
  const m = /^(\[[0-9a-fA-F:.]+\]|[^:\s\[\]]+):(\d{1,5})$/.exec(text);
  const port = m ? Number(m[2]) : NaN;
  if (!m || port > 65535) return undefined;
  return { host: m[1]!.replace(/^\[|\]$/g, ""), port };
}
