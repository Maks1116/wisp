import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { Account, CoreInfo, CoreMessage, Profile } from "../protocol.ts";
import { LIMITS_EVERY, type CoreConfig } from "./config.ts";
import type { AgentChoice, Baseline } from "./driver.ts";
import { DEFAULT_PROFILE, profileList, type ProfileSpec } from "./profiles.ts";
import type { Session, SessionHooks } from "./session.ts";

/** How long one profile's account may take to answer before it is shown without one. */
const ACCOUNT_WAIT_MS = 10_000;

/** What the settings state needs from the core around it. */
export type SettingsOptions = {
  defaults?: AgentChoice;
  profiles?: ProfileSpec[];
  switchOnLimit?: boolean;
  switchOrder?: string[];
  limitsEvery?: number;
  remote?: CoreConfig["remote"];
  account?(profile: ProfileSpec): Promise<Account | undefined>;
  baseline?(profile: ProfileSpec): Promise<Baseline | undefined>;
  forget?(profile: ProfileSpec): void;
  config?: string;
  flags?: { allowBypass: boolean; keepApiKey: boolean };
  reload?(): { ok: true; config: CoreConfig } | { ok: false; problem: string };
  watchMs?: number;
};

type Around = {
  build: string;
  data: string;
  socket: string;
  note(line: string): void;
  broadcast(message: CoreMessage): void;
  sessions(): Iterable<Session>;
  /** Called after a reload put a new `[remote]` table in force. */
  remoteChanged?(remote: CoreConfig["remote"]): void;
  /** What `core_info` says of the remote listener. */
  remoteInfo?(): CoreInfo["remote"];
  /** The latest limits, for `core_info`. */
  limits?(): CoreInfo["limits"];
  /** The connected workers, for `core_info`. */
  workers?(): CoreInfo["workers"];
};

export type Settings = ReturnType<typeof coreSettings>;

/**
 * `[agent]` and `[profiles]` in force, with what the backend said of each profile: its baseline
 * and its account. Replaced whole when the config file changes.
 */
export function coreSettings(options: SettingsOptions, around: Around) {
  const { note, broadcast } = around;
  const withDefault = (given: ProfileSpec[]) => (given.some((p) => p.id === DEFAULT_PROFILE) ? given : [{ id: DEFAULT_PROFILE }, ...given]);
  let settings: { defaults: AgentChoice; switchOnLimit: boolean; switchOrder?: string[]; limitsEvery: number; remote: CoreConfig["remote"] } = {
    defaults: options.defaults ?? {},
    switchOnLimit: options.switchOnLimit ?? false,
    limitsEvery: options.limitsEvery ?? LIMITS_EVERY,
    ...(options.switchOrder ? { switchOrder: options.switchOrder } : {}),
    remote: options.remote ?? {},
  };
  let specs: ProfileSpec[] = withDefault(options.profiles ?? []);
  /** Every profile folder the config has named, so a session on a removed profile keeps running there. */
  const named = new Map(specs.map((s) => [s.id, s]));
  const baselines = new Map<string, Baseline>();
  const asking = new Map<string, Promise<Baseline | undefined>>();
  /** The last account each profile reported. Kept in memory only, never logged. */
  const accounts = new Map<string, Account>();
  /** Profiles whose account came back as not signed in when last asked. */
  const signedOut = new Set<string>();
  const defaultProfile = () => settings.defaults.profile ?? DEFAULT_PROFILE;

  const profilesHook: NonNullable<SessionHooks["profiles"]> = {
    list: () => profileList(specs),
    spec: (id) => named.get(id),
    order: settings.switchOrder ?? specs.map((p) => p.id),
    switchOnLimit: settings.switchOnLimit,
    limited: new Map(),
  };

  function baselineOf(profile: string): Baseline | undefined {
    const known = baselines.get(profile);
    if (known) return known;
    const spec = specs.find((s) => s.id === profile);
    if (!options.baseline || !spec || asking.has(profile)) return undefined;
    const asked = options
      .baseline(spec)
      .then((b) => {
        if (!b) return undefined;
        baselines.set(profile, b);
        for (const session of around.sessions()) if (session.profileOf() === profile) session.fill(b);
        if (profile === defaultProfile()) broadcast(agentDefaults()!);
        return b;
      })
      .catch(() => {
        note(`the backend's models for ${profile} could not be read`);
        return undefined;
      })
      .finally(() => asking.delete(profile));
    asking.set(profile, asked);
    return undefined;
  }

  /** What a prompt in a new session would run with, once the backend answered for the default profile. */
  function agentDefaults(): CoreMessage | undefined {
    const b = baselines.get(defaultProfile());
    if (!b) return undefined;
    const d = settings.defaults;
    const model = d.model ?? b.model;
    const entry = b.models.find((m) => m.id === model);
    const mode = d.mode ?? b.mode;
    return {
      type: "agent_defaults",
      backend: "claude",
      model,
      ...(entry?.resolved ? { resolved: entry.resolved } : {}),
      ...(entry?.name ? { modelName: entry.name } : {}),
      ...(d.effort ? { effort: d.effort } : {}),
      ...(mode ? { mode } : {}),
      profile: defaultProfile(),
    };
  }

  /** What `core_info` answers and pushes. */
  function coreInfo(profiles: Profile[]): { type: "core_info" } & CoreInfo {
    const { defaults, switchOnLimit } = settings;
    const remote = around.remoteInfo?.();
    const limits = around.limits?.();
    const workers = around.workers?.();
    return {
      ...(limits?.length ? { limits } : {}),
      type: "core_info",
      core: around.build,
      data: around.data,
      socket: around.socket,
      ...(options.config ? { config: resolve(options.config), configExists: existsSync(options.config) } : {}),
      allowBypass: options.flags?.allowBypass ?? false,
      keepApiKey: options.flags?.keepApiKey ?? false,
      defaults: { ...defaults, switchOnLimit, switchOrder: profilesHook.order },
      profiles,
      ...(remote ? { remote } : {}),
      ...(workers?.length ? { workers } : {}),
    };
  }

  const withKnown = (list: Profile[]): Profile[] =>
    list.map((p) => (p.available && accounts.has(p.id) ? { ...p, account: accounts.get(p.id)! } : p));

  /** The profiles with each available one's account asked afresh. Errors are noted without their text, which may name the account. */
  async function profilesNow(): Promise<Profile[]> {
    const list = profileList(specs);
    const ask = options.account;
    if (!ask) return list;
    await Promise.all(
      list.map(async (p) => {
        if (!p.available) return accounts.delete(p.id);
        const spec = specs.find((s) => s.id === p.id)!;
        const timeout = new Promise<"late">((done) => setTimeout(() => done("late"), ACCOUNT_WAIT_MS).unref?.());
        try {
          const account = await Promise.race([ask(spec), timeout]);
          if (account === "late") return note(`account of ${p.id} did not answer in time`);
          if (account) accounts.set(p.id, account);
          else accounts.delete(p.id);
          if (account) signedOut.delete(p.id);
          else signedOut.add(p.id);
        } catch {
          note(`account of ${p.id} could not be read`);
        }
      }),
    );
    return withKnown(list);
  }

  /** Pushes the profiles and `core_info` as they stand, then again once accounts answered. */
  function pushProfiles() {
    broadcast({ type: "profiles", profiles: withKnown(profileList(specs)) });
    broadcast(coreInfo(withKnown(profileList(specs))));
    void profilesNow().then((profiles) => {
      broadcast({ type: "profiles", profiles });
      broadcast(coreInfo(profiles));
    });
  }

  /** Pushes `core_info` alone, when something it reports changed outside the config, as the relay link. */
  function pushInfo() {
    broadcast(coreInfo(withKnown(profileList(specs))));
  }

  /** Puts a changed config in force: new sessions take it, running ones keep their choices. */
  function apply(config: CoreConfig) {
    const before = new Map(specs.map((s) => [s.id, s.dir]));
    const remoteBefore = JSON.stringify(settings.remote);
    settings = {
      defaults: config.defaults,
      switchOnLimit: config.switchOnLimit,
      ...(config.switchOrder ? { switchOrder: config.switchOrder } : {}),
      limitsEvery: config.limitsEvery,
      remote: config.remote,
    };
    specs = withDefault(config.profiles);
    for (const spec of specs) {
      if (before.has(spec.id) && before.get(spec.id) === spec.dir) continue;
      // A new folder, or one moved: what was known of the old one does not hold.
      baselines.delete(spec.id);
      accounts.delete(spec.id);
    }
    for (const spec of specs) named.set(spec.id, spec);
    hooks.defaults = settings.defaults;
    profilesHook.order = settings.switchOrder ?? specs.map((p) => p.id);
    profilesHook.switchOnLimit = settings.switchOnLimit;
    for (const problem of config.problems) note(`config: ${problem}`);
    note("config reloaded");
    if (JSON.stringify(settings.remote) !== remoteBefore) around.remoteChanged?.(settings.remote);
    pushProfiles();
    const known = agentDefaults();
    if (known) broadcast(known);
    else baselineOf(defaultProfile());
  }

  /** Asks one profile again: what the backend keeps of it is dropped first. */
  function refresh(spec: ProfileSpec) {
    options.forget?.(spec);
    baselines.delete(spec.id);
    accounts.delete(spec.id);
    baselineOf(spec.id);
    pushProfiles();
  }

  let seen = "none";
  const stamp = (file: string) => {
    try {
      const s = statSync(file);
      return `${s.mtimeMs} ${s.size} ${s.ino}`;
    } catch {
      return "none";
    }
  };

  /** Reads the config file now, as after a write the core made itself, so the watcher does not read it twice. */
  function reloadNow(): { ok: true } | { ok: false; problem: string } {
    if (!options.config || !options.reload) return { ok: false, problem: "the core has no config file to read" };
    seen = stamp(options.config);
    const read = options.reload();
    if (!read.ok) {
      note(`config: ${read.problem}. The core kept the settings in force`);
      return read;
    }
    apply(read.config);
    return { ok: true };
  }

  /**
   * Looks at the config file every `watchMs` and reloads it after a change. Polling the file's
   * size and time sees a file written in place, replaced whole, created, or removed alike.
   */
  function watch(): () => void {
    const file = options.config;
    if (!file || !options.reload) return () => {};
    seen = stamp(file);
    const timer = setInterval(() => {
      if (stamp(file) !== seen) reloadNow();
    }, options.watchMs ?? 500);
    timer.unref?.();
    return () => clearInterval(timer);
  }

  const hooks = { defaults: settings.defaults, profiles: profilesHook };

  return {
    hooks,
    get specs() {
      return specs;
    },
    get remote() {
      return settings.remote;
    },
    limitsEvery: () => settings.limitsEvery,
    /** Known to need a sign-in: its folder is missing, or its account said it is not signed in. */
    needsLogin: (id: string) => !profileList(specs).find((p) => p.id === id)?.available || signedOut.has(id),
    defaultProfile,
    baselineOf,
    agentDefaults,
    coreInfo,
    pushInfo,
    withKnown,
    profilesNow,
    refresh,
    reloadNow,
    watch,
  };
}
