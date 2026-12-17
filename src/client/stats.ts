// What `stats` answers, in the few words every client shows: the terminal panel, `wisp stats` and
// the web page. Who a row is was decided by the core (kb/usage-ledger.md).
import type { Result, StatsPerson, StatsWindow } from "../protocol.ts";
import { windowName } from "./limits-cli.ts";

export type Stats = Omit<Extract<Result, { type: "stats" }>, "type">;

/** 1.2M, 340k, 87. */
export function count(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, "")}k`;
  if (n < 1_000_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  return `${(n / 1_000_000_000).toFixed(1).replace(/\.0$/, "")}B`;
}

/** 45s, 12m, 3h 12m. */
export function length(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 60)}h`;
}

export function dollars(usd: number): string {
  return `$${usd < 10 ? usd.toFixed(2) : Math.round(usd)}`;
}

/** One person's lifetime numbers, without the name. */
export function personNumbers(p: StatsPerson): string {
  return [
    `${count(p.tokens)} tokens`,
    `peak ${count(p.peakDay)}/day`,
    `longest ${length(p.longestTurnMs)}`,
    `streak ${p.streak}d`,
    `best ${p.longestStreak}d`,
  ].join("   ");
}

/** "5 hours   62% used", or the window's name alone when the percent is not known. */
export function windowHead(w: StatsWindow): string {
  return w.usedPercent === undefined ? windowName(w.name) : `${windowName(w.name)}   ${w.usedPercent}% used`;
}

/** "$3.20 of $5   340k tokens" when the row has a budget. */
export function spendNumbers(p: StatsWindow["people"][number]): string {
  const budget = p.budget === undefined ? "" : ` of ${Number.isInteger(p.budget) ? `$${p.budget}` : dollars(p.budget)}`;
  return `${dollars(p.costUsd)}${budget}   ${count(p.tokens)} tokens`;
}

/** The `~` marks the share as an estimate. */
export const shareText = (share: number | undefined) => (share === undefined ? "" : `~${Math.round(share)}%`);

/** The whole answer as text, for `wisp stats`. `label` names a profile. */
export function statsText(stats: Stats, label: (profile: string) => string): string {
  if (!stats.people.length) return "no turns yet\n";
  const width = Math.max(...stats.people.map((p) => p.who.length), 3);
  const lines = stats.people.map((p) => `${p.who.padEnd(width)}   ${personNumbers(p)}`);
  for (const account of stats.accounts) {
    for (const w of account.windows) {
      if (!w.people.length) continue;
      lines.push("", `${label(account.profile)}   ${windowHead(w)}`);
      for (const p of w.people) {
        const share = shareText(p.share);
        lines.push(`  ${p.who.padEnd(width)}   ${spendNumbers(p)}${share ? `   ${share}` : ""}`);
      }
    }
  }
  return `${lines.join("\n")}\n`;
}
