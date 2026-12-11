import type { Glyphs } from "../defaults.ts";
import type { Line, Span } from "../grid.ts";

/** Text on a filled role colour, with the theme's optional end caps. */
export function pill(text: string, role: string, glyphs: Glyphs, fg = "onAccent"): Span[] {
  const spans: Span[] = [];
  if (glyphs.pillLeft) spans.push({ text: glyphs.pillLeft, style: { fg: role } });
  spans.push({ text: ` ${text} `, style: { fg, bg: role, bold: true } });
  if (glyphs.pillRight) spans.push({ text: glyphs.pillRight, style: { fg: role } });
  return spans;
}

/**
 * Ten cells: what is used in `meterSpent`, what is left in `success`, `warn` or `error` by how
 * much is left. `role` is that status colour, for the number beside the meter.
 */
/** `mark`: a share of the whole, drawn as `meterMark` in that cell whether it is used or left. */
export function meter(left: number, glyphs: Glyphs, usedFirst = true, size = 10, mark?: number): { spans: Span[]; role: string } {
  const fraction = Math.max(0, Math.min(1, left));
  const kept = Math.round(fraction * size);
  const role = fraction >= 0.5 ? "success" : fraction >= 0.2 ? "warn" : "error";
  const cells: { char: string; role: string }[] = [
    ...Array.from({ length: size - kept }, () => ({ char: glyphs.meterUsed, role: "meterSpent" })),
    ...Array.from({ length: kept }, () => ({ char: glyphs.meterLeft, role })),
  ];
  if (mark !== undefined && mark > 0 && mark < 1) cells[Math.min(size - 1, Math.floor(mark * size))] = { char: glyphs.meterMark, role: "text" };
  if (!usedFirst) cells.reverse();
  const spans: Span[] = [];
  for (const cell of cells) {
    const last = spans.at(-1);
    if (last?.style?.fg === cell.role) last.text += cell.char;
    else spans.push({ text: cell.char, style: { fg: cell.role } });
  }
  return { spans, role };
}

export function home(path: string, homeDir: string): string {
  if (homeDir && (path === homeDir || path.startsWith(homeDir + "/"))) return "~" + path.slice(homeDir.length);
  return path;
}

export function folderName(path: string, homeDir: string): string {
  if (path === homeDir) return "~";
  return path.split("/").filter(Boolean).at(-1) ?? "/";
}

export function tokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, "")}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

/** A limit window's label: the configured one, else its name without underscores, capped. */
export function windowLabel(name: string, labels: Record<string, string>): string {
  return labels[name] ?? name.replace(/_/g, "").slice(0, 8);
}

/** When a limit resets, in local time: the clock time today, else the weekday too. */
export function resetTime(at: number, now: number): string {
  const d = new Date(at);
  const clock = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (d.toDateString() === new Date(now).toDateString()) return clock;
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]} ${clock}`;
}

export function cost(usd: number): string {
  return `$${usd < 1 ? usd.toFixed(4) : usd.toFixed(2)}`;
}

export function seconds(ms: number): string {
  return ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60_000)}m${Math.round((ms % 60_000) / 1000)}s`;
}

export function spinner(glyphs: Glyphs, now: number): string {
  return glyphs.spinner[Math.floor(now / 80) % glyphs.spinner.length]!;
}

/** Joins groups of spans with plain space, the separator the look uses. */
export function joined(groups: Span[][], gap = "   "): Line {
  return groups.filter((g) => g.length).flatMap((g, i) => (i ? [{ text: gap }, ...g] : g));
}

export function modelRole(model: string): string {
  if (/opus/i.test(model)) return "modelOpus";
  if (/sonnet/i.test(model)) return "modelSonnet";
  if (/haiku/i.test(model)) return "modelHaiku";
  return "modelOther";
}
