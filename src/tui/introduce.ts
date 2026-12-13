import type { Device } from "../protocol.ts";
import { coreKeys, nameOf } from "./cores.ts";
import type { Key } from "./keys.ts";
import type { Effect, State } from "./state.ts";
import type { IntroduceView } from "./types.ts";
import type { SettingRow } from "./views/settings.ts";

/** The list of this client's other cores, for letting `device` into them. Each is checked first. */
export function startIntroducing(state: State, device: Device, effects: Effect[]) {
  const rows = coreKeys(state)
    .filter((key) => key !== state.at)
    .map((key) => ({ key, name: nameOf(state, key), status: "checking", picked: false }));
  state.devicesView!.introduce = { device, rows, selected: 0 };
  effects.push({ kind: "probeCores" });
}

/** Keys on the list: up and down, space picks a core that is ready, enter sends, escape goes back. */
export function introduceKey(state: State, key: Key, actions: string[], effects: Effect[]): boolean {
  const view = state.devicesView!;
  const intro = view.introduce!;
  if (key.name === "escape" || actions.includes("devices")) {
    view.introduce = undefined;
    return true;
  }
  if (intro.sending || intro.result) {
    if (key.name === "enter") view.introduce = undefined;
    return true;
  }
  if (actions.includes("up")) intro.selected = Math.max(0, intro.selected - 1);
  else if (actions.includes("down")) intro.selected = Math.min(intro.rows.length - 1, intro.selected + 1);
  else if (key.name === "space" || key.text === " ") {
    const row = intro.rows[intro.selected];
    if (row?.status === "ready") row.picked = !row.picked;
  } else if (key.name === "enter" && intro.rows.some((r) => r.picked)) {
    intro.sending = true;
    effects.push({ kind: "introduce" });
  }
  return true;
}

export function introduceRows(state: State, intro: IntroduceView): SettingRow[] {
  const { glyphs } = state.settings;
  const who = intro.device.name;
  const rows: SettingRow[] = [
    { line: [{ text: `Let ${who} into my other computers`, style: { fg: "accent2", bold: true } }] },
    { line: [] },
  ];
  for (const row of intro.rows) {
    const mark = row.picked ? glyphs.current : " ";
    const status = row.outcome ?? rowStatus(row);
    rows.push({
      id: `intro.${row.key}`,
      act: { kind: "keys" },
      hint: row.status === "ready" && !intro.sending && !intro.result ? "space - pick   enter - let in" : undefined,
      line: [
        { text: `  ${mark} `, style: { fg: "accent" } },
        { text: row.name.padEnd(18), style: { fg: row.status === "ready" ? "text" : "textMute" } },
        ...(status
          ? [{ text: status.text, style: { fg: row.outcome ? (status.ok ? "success" : "error") : "textMute" } }]
          : []),
      ],
    });
  }
  if (intro.result) {
    rows.push(
      { line: [] },
      { line: [{ text: `  ${intro.result.text}`, style: { fg: intro.result.ok ? "success" : "error" } }] },
    );
  } else if (intro.sending) {
    rows.push({ line: [] }, { line: [{ text: "  letting it in", style: { fg: "textMute" } }] });
  }
  return rows;
}

function rowStatus(row: IntroduceView["rows"][number]): { text: string; ok: boolean } | undefined {
  if (row.status === "ready") return row.already ? { text: "already lets it in", ok: true } : undefined;
  if (row.status === "checking") return { text: "checking", ok: true };
  return { text: `not available: ${row.status}`, ok: false };
}
