import type { IntroducedCore } from "../protocol.ts";
import { standing, type KnownCore } from "../client/kept.ts";
import { nameOf } from "./cores.ts";
import type { Key } from "./keys.ts";
import type { Effect, State } from "./state.ts";
import type { Offer } from "./types.ts";
import type { SettingRow } from "./views/settings.ts";

/** An introduction that came through the core `via`, checked. Nothing is kept until the person agrees. */
export function offerArrived(state: State, via: string, by: string, cores: IntroducedCore[], stored: KnownCore[], localKey?: string) {
  (state.offers ??= []).push({ via, by, cores: cores.map((core) => ({ core, standing: standing(stored, core, localKey) })) });
}

/** y keeps the new cores and dials them, n or escape declines, other keys wait. With nothing new any key puts it away. */
export function offerKey(state: State, key: Key, effects: Effect[]): Effect[] {
  const answer = key.text ?? key.name;
  const fresh = state.offers![0]!.cores.some((c) => c.standing === "new");
  if (answer === "y" && fresh) effects.push({ kind: "acceptOffer" });
  else if (!fresh || answer === "n" || key.name === "escape") state.offers!.shift();
  return effects;
}

/** The key's short form: its first 16 hex digits in fours, as people compare them. */
export const shortKey = (key: string) => key.slice(0, 16).replace(/(.{4})(?=.)/g, "$1 ");

const SAID: Record<Offer["cores"][number]["standing"], () => string> = {
  new: () => "new here",
  known: () => "already known here, left as it is",
  local: () => "this is the computer this wisp runs on",
  conflict: () => "conflict: clashes with a kept computer",
};

export function offerRows(state: State): SettingRow[] {
  const offer = state.offers![0]!;
  const fresh = offer.cores.some((c) => c.standing === "new");
  const rows: SettingRow[] = [
    { line: [{ text: "An introduction", style: { fg: "accent2", bold: true } }] },
    { line: [{ text: `  ${offer.by} lets this device into these computers, through ${nameOf(state, offer.via)}.`, style: { fg: "textDim" } }] },
    { line: [{ text: "  Keep only computers you expect: each key is trusted as an invite's would be.", style: { fg: "textMute" } }] },
    { line: [] },
  ];
  for (const { core, standing } of offer.cores)
    rows.push({
      line: [
        { text: `  ${core.name.padEnd(20)}`, style: { fg: standing === "new" ? "text" : "textMute" } },
        { text: `key ${shortKey(core.key)}   `, style: { fg: "textDim" } },
        { text: SAID[standing](), style: { fg: standing === "conflict" ? "warn" : standing === "new" ? "success" : "textMute" } },
      ],
    });
  if (offer.cores.some((c) => c.standing === "conflict")) rows.push({ line: [] }, { line: [{ text: "  A conflict is never kept: the computer known by that name stays as it is.", style: { fg: "warn" } }] });
  if (!fresh) rows.push({ line: [] }, { line: [{ text: "  Nothing here is new: any key puts it away.", style: { fg: "textMute" } }] });
  return rows;
}
