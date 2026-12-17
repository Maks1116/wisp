// `/stats`: who used how much of the accounts, as the core lets this device see it (kb/usage-ledger.md).
import { profileLabel } from "../client/accounts.ts";
import type { Connection } from "../client/connection.ts";
import { personNumbers, type Stats, tokensText, usedText, windowHead } from "../client/stats.ts";
import type { Profile } from "../protocol.ts";
import { openDevices } from "./devices.ts";
import { startLimits } from "./guest-limits.ts";
import { openPanel } from "./panel.ts";
import { type Effect, notice, type State } from "./state.ts";
import type { PanelRow } from "./types.ts";

export function openStats(state: State, effects: Effect[]) {
  openPanel(state, "stats", effects);
  effects.push({ kind: "stats" });
}

/** People first, with this device's own row marked, then each account's windows. */
export function statsRows(stats: Stats, profiles: Profile[]): PanelRow[] {
  const rows: PanelRow[] = stats.people.map((p, i) => ({
    id: `p${i}`,
    label: p.who,
    description: personNumbers(p),
    ...(p.you ? { current: true } : {}),
    ...(p.device ? { device: p.device } : {}),
  }));
  for (const account of stats.accounts) {
    for (const w of account.windows) {
      if (!w.people.length) continue;
      const head = `${profileLabel(profiles, account.profile)}   ${windowHead(w)}`;
      rows.push({ id: `${account.profile} ${w.name}`, label: head, heading: true });
      w.people.forEach((p, i) => {
        const used = usedText(p);
        rows.push({
          id: `${account.profile} ${w.name} ${i}`,
          label: p.who,
          description: tokensText(p.tokens),
          ...(used ? { tags: [used] } : {}),
          ...(p.you ? { current: true } : {}),
        });
      });
    }
  }
  return rows;
}

/** From a person's row at the core's machine, that device's limits on the devices screen. */
export function statsLimits(state: State, row: PanelRow | undefined, effects: Effect[]): boolean {
  if (!state.local || !row?.device) return false;
  openDevices(state, effects);
  state.devicesView!.selected = `device.${row.device}`;
  startLimits(state, { id: row.device, name: row.label });
  return true;
}

export async function statsRequest(state: State, c: Connection, changed: () => void) {
  try {
    const { type: _, ...stats } = await c.request({ type: "stats" });
    if (state.panel?.kind === "stats") state.panel.rows = statsRows(stats, state.profiles);
  } catch (error) {
    if (state.panel?.kind === "stats") state.panel.rows = [];
    notice(state, (error as Error).message, "warn", 6000);
  }
  changed();
}
