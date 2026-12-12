import type { Grid, Line } from "../grid.ts";
import type { State } from "../state.ts";
import { truncate } from "../text.ts";
import { devicesTop, deviceRows } from "./devices.ts";
import { settingsRows, settingsTop, type SettingRow } from "./settings.ts";
import { screenAlert } from "./status.ts";
import { offerRows } from "../offer.ts";

type Pane = { x: number; y: number; width: number; height: number };

/** A screen that takes the transcript's place: settings, devices and the ticket, or the keys. */
export const onScreen = (state: State) => !!(state.offers?.length || state.settingsView || state.devicesView || state.help);

/** Rows the footer takes: the key hints, and a notice or an unhealthy connection above them. */
export const footerRows = (state: State) => 1 + (screenAlert(state).length ? 1 : 0);

/** The selected row's keys and how to leave, for the bottom line. */
function hints(state: State, scrolls: boolean): string {
  const { keys } = state.settings;
  const scroll = `${keys.up[0] ?? ""} and ${keys.down[0] ?? ""} scroll`;
  if (state.help) return `${scroll}   any other key goes back`;
  if (state.offers?.length) return state.offers[0]!.cores.some((c) => c.standing === "new") ? "y keeps the new cores and connects   n declines" : "any key puts it away";
  if (state.devicesView?.introduce) return deviceRows(state).find((r) => r.id === `intro.${state.devicesView!.introduce!.rows[state.devicesView!.introduce!.selected]?.key}`)?.hint ?? (state.devicesView.introduce.result ? "enter or escape goes back" : "escape goes back");
  const leave = "escape goes back";
  if (state.devicesView?.ticket) return ["enter copies the ticket", scrolls && scroll, leave].filter(Boolean).join("   ");
  const view = state.settingsView ?? state.devicesView;
  if (!view) return leave;
  if (view.confirm) return "y confirms, any other key keeps it";
  const rows: SettingRow[] = state.settingsView ? settingsRows(state) : deviceRows(state);
  const row = rows.find((r) => r.id !== undefined && r.id === view.selected);
  if (view.input) return row?.hint ?? "enter keeps it, escape drops it";
  const what = row?.about ? "enter copies" : row?.hint ?? (row?.act ? "enter chooses" : "");
  return [what, leave].filter(Boolean).join("   ");
}

/** Whether rows are hidden above or below the pane, for a mark that says so. */
function hidden(state: State, pane: Pane): { above: boolean; below: boolean } {
  const of = (rows: number, top: number) => ({ above: top > 0, below: top + pane.height < rows });
  if (state.offers?.length) return of(offerRows(state).length, 0);
  if (state.settingsView) {
    const rows = settingsRows(state);
    return of(rows.length, settingsTop(state, rows, pane.height));
  }
  if (state.devicesView) {
    const rows = deviceRows(state);
    return of(rows.length, devicesTop(state, rows, pane.height));
  }
  return { above: false, below: false };
}

/** The footer under a screen: one dim line of keys, a mark when rows are hidden, a notice above. */
export function drawFooter(state: State, grid: Grid, pane: Pane) {
  const { glyphs } = state.settings;
  const y = pane.y + pane.height;
  const alert = screenAlert(state);
  if (alert.length) grid.line(pane.x, y, alert, pane.x + pane.width);
  const { above, below } = hidden(state, pane);
  const mark = above && below ? `${glyphs.moreAbove}${glyphs.newBelow} more` : above ? `${glyphs.moreAbove} more above` : below ? `${glyphs.newBelow} more below` : "";
  const room = pane.width - (mark ? Bun.stringWidth(mark) + 3 : 0);
  const line: Line = [{ text: truncate(hints(state, above || below), Math.max(0, room), glyphs.ellipsis), style: { fg: "textMute" } }];
  grid.line(pane.x, y + (alert.length ? 1 : 0), line, pane.x + pane.width);
  if (mark) grid.put(pane.x + pane.width - Bun.stringWidth(mark), y + (alert.length ? 1 : 0), mark, { fg: "accent", bold: true });
}
