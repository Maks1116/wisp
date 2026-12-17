import type { LimitWindow, StatsAccount, StatsPerson, StatsWindow } from "../protocol.ts";
import { entryTokens, type LedgerEntry } from "./usage-ledger.ts";

/**
 * Who asks. `full`: a person at the core's machine (no `device`) or a device of full access, who
 * sees names. `guest`: a device of `own` reach, who sees only numbers for everyone else.
 */
export type Viewer = { kind: "full"; device?: string } | { kind: "guest"; device: string };

export type StatsInput = {
  entries: readonly LedgerEntry[];
  viewer: Viewer;
  /** Whether a device is a guest now. The rest belong with the owner. */
  isGuest(device: string): boolean;
  limits: { backend: string; profile: string; windows: LimitWindow[] }[];
  now: number;
  /** A guest's budget in dollars for a window, shown on its row to itself and to a full viewer. */
  budget?(device: string, window: string): number | undefined;
};

const DAY_MS = 86_400_000;
/** The plan windows stats and guest budgets count over, by length. */
export const WINDOWS: Record<string, number> = { five_hour: 5 * 3_600_000, seven_day: 7 * DAY_MS };

/**
 * Where a window began: its kept reset time less its length, else its length back from now. A
 * window past its reset says nothing of the one running now. `kept` is that window, if known.
 */
export function windowSince(name: string, known: LimitWindow | undefined, now: number): number {
  const length = WINDOWS[name] ?? 0;
  const kept = known && known.resetsAt !== undefined && known.resetsAt > now ? known : undefined;
  return kept ? kept.resetsAt! - length : now - length;
}

/** The core's local day of a moment, as a count of days. */
export function localDay(at: number): number {
  return Math.floor((at - new Date(at).getTimezoneOffset() * 60_000) / DAY_MS);
}

/** `device`: the one device a row stands for, when the viewer may know it. */
type Person = { key: string; who: string; you: boolean; device?: string };

/**
 * Names each entry's person for this viewer. A guest's numbers follow the order the guests first
 * spent in, so they hold from one ask to the next and say nothing of a device's id or name.
 */
function people(input: StatsInput): (e: LedgerEntry) => Person {
  const { viewer } = input;
  if (viewer.kind === "full") {
    const names = new Map<string, string>();
    for (const e of input.entries) names.set(e.device ?? "", e.name);
    return (e) => {
      const key = e.device ?? "";
      const name = names.get(key) || (e.device ? "a device" : "this computer");
      return { key, who: name, you: key === (viewer.device ?? ""), ...(e.device ? { device: e.device } : {}) };
    };
  }
  const numbers = new Map<string, number>();
  for (const e of input.entries) {
    const d = e.device;
    if (d === undefined || d === viewer.device || numbers.has(d) || !input.isGuest(d)) continue;
    numbers.set(d, numbers.size + 1);
  }
  return (e) => {
    if (e.device === viewer.device) return { key: "you", who: "you", you: true, device: viewer.device };
    const n = e.device === undefined ? undefined : numbers.get(e.device);
    if (n === undefined) return { key: "owner", who: "owner", you: false };
    return { key: `guest ${n}`, who: `guest ${n}`, you: false };
  };
}

function streaks(days: Set<number>, today: number): { streak: number; longestStreak: number } {
  const sorted = [...days].sort((a, b) => a - b);
  let longestStreak = 0;
  let run = 0;
  for (let i = 0; i < sorted.length; i++) {
    run = i > 0 && sorted[i] === sorted[i - 1]! + 1 ? run + 1 : 1;
    longestStreak = Math.max(longestStreak, run);
  }
  let streak = 0;
  // A streak lives until today ends without a turn.
  let day = days.has(today) ? today : today - 1;
  while (days.has(day)) {
    streak++;
    day--;
  }
  return { streak, longestStreak };
}

function personStats(who: Person, entries: LedgerEntry[], today: number): StatsPerson {
  const perDay = new Map<number, number>();
  let tokens = 0;
  let costUsd = 0;
  let longestTurnMs = 0;
  for (const e of entries) {
    const t = entryTokens(e);
    tokens += t;
    costUsd += e.costUsd ?? 0;
    longestTurnMs = Math.max(longestTurnMs, e.durationMs);
    const day = localDay(e.at);
    perDay.set(day, (perDay.get(day) ?? 0) + t);
  }
  return {
    who: who.who,
    ...(who.you ? { you: true } : {}),
    turns: entries.length,
    tokens,
    costUsd,
    peakDay: Math.max(0, ...perDay.values()),
    longestTurnMs,
    ...streaks(new Set(perDay.keys()), today),
  };
}

function windowOf(
  name: string,
  known: LimitWindow | undefined,
  entries: LedgerEntry[],
  input: StatsInput,
  person: (e: LedgerEntry) => Person,
): StatsWindow {
  // A window past its reset says nothing of the one running now.
  const kept = known && (known.resetsAt === undefined || known.resetsAt > input.now) ? known : undefined;
  const since = windowSince(name, known, input.now);
  const spent = new Map<string, { who: Person; tokens: number; costUsd: number }>();
  for (const e of entries) {
    if (e.at < since) continue;
    const who = person(e);
    const s = spent.get(who.key) ?? { who, tokens: 0, costUsd: 0 };
    s.tokens += entryTokens(e);
    s.costUsd += e.costUsd ?? 0;
    spent.set(who.key, s);
  }
  const total = [...spent.values()].reduce((sum, s) => sum + s.costUsd, 0);
  const used = kept?.usedPercent;
  return {
    name,
    since,
    ...(kept?.resetsAt !== undefined ? { resetsAt: kept.resetsAt } : {}),
    ...(used !== undefined ? { usedPercent: used } : {}),
    people: [...spent.values()]
      .sort((a, b) => b.costUsd - a.costUsd || b.tokens - a.tokens)
      .map((s) => ({
        who: s.who.who,
        ...(s.who.you ? { you: true } : {}),
        tokens: s.tokens,
        costUsd: s.costUsd,
        ...(used !== undefined && total > 0 ? { share: Math.round((s.costUsd / total) * used * 10) / 10 } : {}),
        ...budgetOf(s.who, name, input),
      })),
  };
}

function budgetOf(who: Person, window: string, input: StatsInput): { budget?: number } {
  if (!who.device || !input.isGuest(who.device)) return {};
  const budget = input.budget?.(who.device, window);
  return budget === undefined ? {} : { budget };
}

/**
 * The stats a viewer may see, decided here and never in a client. Rows carry only a label and
 * numbers: no device id, device name, session, folder or email of anyone but a full viewer's names.
 */
export function usageStats(input: StatsInput): { people: StatsPerson[]; accounts: StatsAccount[] } {
  const person = people(input);
  const today = localDay(input.now);
  const grouped = new Map<string, { who: Person; entries: LedgerEntry[] }>();
  const byProfile = new Map<string, LedgerEntry[]>();
  for (const e of input.entries) {
    const who = person(e);
    const g = grouped.get(who.key) ?? { who, entries: [] };
    g.entries.push(e);
    grouped.set(who.key, g);
    const list = byProfile.get(e.profile) ?? [];
    list.push(e);
    byProfile.set(e.profile, list);
  }
  const rows = [...grouped.values()].map((g) => personStats(g.who, g.entries, today));
  rows.sort((a, b) => Number(!!b.you) - Number(!!a.you) || b.tokens - a.tokens);
  const viewer = input.viewer;
  // A guest sees only the accounts it spent on, as its core_info shows only their limits.
  const mine = (list: LedgerEntry[]) => viewer.kind === "full" || list.some((e) => e.device === viewer.device);
  const accounts: StatsAccount[] = [];
  for (const [profile, list] of byProfile) {
    if (!mine(list)) continue;
    const kept = input.limits.find((l) => l.backend === "claude" && l.profile === profile)?.windows ?? [];
    const windows = Object.keys(WINDOWS).map((name) =>
      windowOf(
        name,
        kept.find((w) => w.name === name),
        list,
        input,
        person,
      ),
    );
    accounts.push({ profile, windows });
  }
  return { people: rows, accounts };
}
