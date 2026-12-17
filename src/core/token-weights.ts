// What each kind of token weighs, per model, so turns of different shapes compare: a turn's
// "units" are its tokens times these weights (kb/guest-limits.md).
import type { LedgerEntry } from "./usage-ledger.ts";

export const KINDS = ["input", "output", "cacheRead", "cacheWrite", "subagents"] as const;
export type Kind = (typeof KINDS)[number];
export type Weights = Record<Kind, number>;
export type TokenCount = { [K in Kind]?: number };

/** The usual price ratios, input 1. A subagent's tokens are not split by kind, so they weigh as input. */
export const FALLBACK_RATIOS: Weights = { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25, subagents: 1 };
/** Turns with a cost a model needs before its own weights are fitted. */
export const FIT_MIN_TURNS = 30;

const count = (t: TokenCount, k: Kind) => t[k] ?? 0;

export function units(t: TokenCount, w: Weights): number {
  return KINDS.reduce((sum, k) => sum + count(t, k) * w[k], 0);
}

const priced = (e: LedgerEntry) => e.costUsd !== undefined && e.costUsd > 0;

function scaled(entries: LedgerEntry[]): Weights | undefined {
  const cost = entries.reduce((sum, e) => sum + e.costUsd!, 0);
  const plain = entries.reduce((sum, e) => sum + units(e, FALLBACK_RATIOS), 0);
  if (cost <= 0 || plain <= 0) return undefined;
  const scale = cost / plain;
  return Object.fromEntries(KINDS.map((k) => [k, FALLBACK_RATIOS[k] * scale])) as Weights;
}

/** Solves `a x = b` by elimination with partial pivoting. Undefined when it is singular. */
function solve(a: number[][], b: number[]): number[] | undefined {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[pivot]![c]!)) pivot = r;
    if (Math.abs(m[pivot]![c]!) < 1e-12) return undefined;
    [m[c], m[pivot]] = [m[pivot]!, m[c]!];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r]![c]! / m[c]![c]!;
      for (let k = c; k <= n; k++) m[r]![k] = m[r]![k]! - f * m[c]![k]!;
    }
  }
  return m.map((row, i) => row[n]! / row[i]!);
}

/**
 * Least squares of cost over the kinds a model's turns used, each column scaled to its mean so
 * cache reads in the millions and outputs in the hundreds stay comparable. A kind never used
 * keeps its ratio to input. Undefined when a weight comes out zero or less: the data cannot say.
 */
function fitted(entries: LedgerEntry[]): Weights | undefined {
  const used = KINDS.filter((k) => entries.some((e) => count(e, k) > 0));
  if (!used.includes("input") || !used.includes("output")) return undefined;
  const mean = used.map((k) => entries.reduce((s, e) => s + count(e, k), 0) / entries.length);
  const rows = entries.map((e) => used.map((k, i) => count(e, k) / mean[i]!));
  const ata = used.map((_, i) => used.map((_, j) => rows.reduce((s, r) => s + r[i]! * r[j]!, 0)));
  const atb = used.map((_, i) => rows.reduce((s, r, n) => s + r[i]! * entries[n]!.costUsd!, 0));
  const x = solve(ata, atb);
  if (!x || x.some((v) => !(v > 0))) return undefined;
  const w = Object.fromEntries(used.map((k, i) => [k, x[i]! / mean[i]!])) as Partial<Weights>;
  const input = w.input!;
  return Object.fromEntries(KINDS.map((k) => [k, w[k] ?? FALLBACK_RATIOS[k] * input])) as Weights;
}

/**
 * Weights per model from the ledger's turns that carry a cost: fitted with enough of them, else the
 * usual ratios scaled to what that model's turns cost, else to what all turns cost. With no cost
 * anywhere the ratios as they are: units then compare turns, which is all a rate needs.
 */
export function learnWeights(entries: readonly LedgerEntry[]): (model?: string) => Weights {
  const byModel = new Map<string, LedgerEntry[]>();
  const all: LedgerEntry[] = [];
  for (const e of entries) {
    if (!priced(e)) continue;
    all.push(e);
    const list = byModel.get(e.model ?? "") ?? [];
    list.push(e);
    byModel.set(e.model ?? "", list);
  }
  const general = scaled(all) ?? FALLBACK_RATIOS;
  const learned = new Map<string, Weights>();
  for (const [model, list] of byModel) {
    const own = (list.length >= FIT_MIN_TURNS ? fitted(list) : undefined) ?? scaled(list);
    if (own) learned.set(model, own);
  }
  return (model) => learned.get(model ?? "") ?? general;
}
