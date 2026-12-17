// Asks GitHub for a newer release, or how far this wisp's commit is behind main, at most every 6 hours
// (kb/update-check.md).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { compareVersions, packageVersion, VERSION_FORM } from "../build.ts";
import { thisCommit } from "./commit.ts";

export const REPO = "atvalerie/wisp";

/** How often GitHub is asked. Its anonymous limit is 60 requests an hour per address. */
export const EVERY_MS = 6 * 60 * 60 * 1000;

const TIMEOUT_MS = 5000;

/**
 * `behind`: commits on main this one lacks. `differs`: GitHub does not know this commit.
 * `release`: a newer release than this version, its changelog lines as `subjects`.
 */
export type Update = { behind: number; subjects: string[]; differs?: true; release?: string };

/** `releases` asks for the latest release, `commits` for main's new commits. */
export type Follow = "releases" | "commits";

export type UpdateSettings = { check: boolean; repo: string; follow: Follow };

/**
 * `[update]` of the client's config file: `check = false` turns the check off, `repo` names another,
 * `follow` is `releases` or `commits`. Unset, a checkout follows commits, as it is run, and a compiled
 * wisp follows releases. `WISP_UPDATE_CHECK=off` turns the check off too, as the tests do.
 */
export function updateSettings(
  configFile: string,
  env = process.env,
  source: boolean = !!thisCommit()?.source,
): UpdateSettings {
  const on = env.WISP_UPDATE_CHECK !== "off";
  const usual: Follow = source ? "commits" : "releases";
  try {
    const table = (Bun.TOML.parse(readFileSync(configFile, "utf8")) as Record<string, unknown>).update as
      | Record<string, unknown>
      | undefined;
    const repo = typeof table?.repo === "string" && /^[\w.-]+\/[\w.-]+$/.test(table.repo) ? table.repo : REPO;
    const follow = table?.follow === "releases" || table?.follow === "commits" ? table.follow : usual;
    return { check: on && table?.check !== false, repo, follow };
  } catch {
    return { check: on, repo: REPO, follow: usual };
  }
}

type Kept = { at: number; sha: string; repo: string; follow?: Follow; version?: string; update: Update };

type Opts = {
  sha: string;
  repo: string;
  /** Commits unless given. */
  follow?: Follow;
  /** This wisp's version, package.json's unless given: a release is news only when newer. */
  version?: string;
  /** The file the last answer is kept in. */
  cache: string;
  fetch?: typeof fetch;
  now?: number;
};

/** The kept answer for this commit and repository, if younger than `EVERY_MS`. */
export function keptUpdate(o: Opts): Update | undefined {
  try {
    const kept = JSON.parse(readFileSync(o.cache, "utf8")) as Kept;
    const fresh = (o.now ?? Date.now()) - kept.at < EVERY_MS;
    const same = kept.sha === o.sha && kept.repo === o.repo && (kept.follow ?? "commits") === (o.follow ?? "commits");
    return fresh && same && kept.version === versionOf(o) ? kept.update : undefined;
  } catch {
    return undefined;
  }
}

/** The kept answer, else one asked of GitHub and kept. Undefined on any failure, said nowhere. */
export async function checkUpdate(o: Opts): Promise<Update | undefined> {
  const kept = keptUpdate(o);
  if (kept) return kept;
  try {
    const update = o.follow === "releases" ? await askRelease(o) : await ask(o);
    if (!update) return undefined;
    if (!existsSync(dirname(o.cache))) mkdirSync(dirname(o.cache), { recursive: true });
    const keep: Kept = {
      at: o.now ?? Date.now(),
      sha: o.sha,
      repo: o.repo,
      ...(o.follow ? { follow: o.follow } : {}),
      ...(versionOf(o) ? { version: versionOf(o) } : {}),
      update,
    };
    writeFileSync(o.cache, JSON.stringify(keep));
    return update;
  } catch {
    return undefined;
  }
}

const versionOf = (o: Opts) => (o.follow === "releases" ? (o.version ?? packageVersion()) : undefined);

const getter = (o: Opts) => (path: string) =>
  (o.fetch ?? fetch)(`https://api.github.com/repos/${o.repo}/${path}`, {
    headers: { "User-Agent": "wisp" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

/** The latest release, as news when it is newer than this version. A 404 is no release yet: nothing new. */
async function askRelease(o: Opts): Promise<Update | undefined> {
  const latest = await getter(o)("releases/latest");
  if (latest.status === 404) return { behind: 0, subjects: [] };
  if (!latest.ok) return undefined;
  const body = (await latest.json()) as { tag_name?: unknown; body?: unknown };
  const tag = typeof body.tag_name === "string" ? body.tag_name.replace(/^v/, "") : "";
  if (!VERSION_FORM.test(tag)) return undefined;
  const mine = versionOf(o);
  if (mine && compareVersions(tag, mine) <= 0) return { behind: 0, subjects: [] };
  const subjects = (typeof body.body === "string" ? body.body.split("\n") : [])
    .filter((l) => l.startsWith("- "))
    .map((l) => l.slice(2).replaceAll("`", "").trim().slice(0, 200))
    .slice(0, 50);
  return { behind: 0, subjects, release: tag };
}

async function ask(o: Opts): Promise<Update | undefined> {
  const get = getter(o);
  const compared = await get(`compare/${o.sha}...main`);
  if (compared.ok) {
    const body = (await compared.json()) as { ahead_by?: unknown; commits?: { commit?: { message?: unknown } }[] };
    if (typeof body.ahead_by !== "number") return undefined;
    const subjects = (body.commits ?? [])
      .map((c) => (typeof c.commit?.message === "string" ? c.commit.message.split("\n")[0]!.slice(0, 200) : ""))
      .filter(Boolean)
      .reverse();
    return { behind: body.ahead_by, subjects };
  }
  // A commit made here and never pushed: main can only be said to differ.
  if (compared.status !== 404) return undefined;
  const main = await get("commits/main");
  if (!main.ok) return undefined;
  const head = (await main.json()) as { sha?: unknown; commit?: { message?: unknown } };
  if (typeof head.sha !== "string" || head.sha === o.sha) return { behind: 0, subjects: [] };
  const subject = typeof head.commit?.message === "string" ? head.commit.message.split("\n")[0]!.slice(0, 200) : "";
  return { behind: 0, subjects: subject ? [subject] : [], differs: true };
}

/** `3 new`, or `differs` for a commit GitHub lacks. Undefined when there is nothing to say. */
export function updateWords(update: Update | undefined): string | undefined {
  if (!update) return undefined;
  if (update.release) return `${update.release} available`;
  if (update.differs) return "main differs";
  return update.behind > 0 ? `${update.behind} new` : undefined;
}
