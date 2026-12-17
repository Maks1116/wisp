// The owner's limits for guests on the devices screen (kb/guest-limits.md): the reserve and the
// rule for every guest, or one guest's own rule. Each value is typed in place and saved alone.

import type { Connection } from "../client/connection.ts";
import type { Device, GuestLimitsList, GuestRule, LimitValues } from "../protocol.ts";
import type { Editor } from "./editor.ts";
import type { Line } from "./grid.ts";
import type { Key } from "./keys.ts";
import { editLine } from "./rename.ts";
import { type Effect, notice, type State } from "./state.ts";
import type { LimitsView } from "./types.ts";
import type { SettingRow } from "./views/settings.ts";

type Field = { key: string; label: string; reserve?: boolean };

const FIELDS: Field[] = [
  { key: "reserve.five_hour", label: "reserve 5 hours", reserve: true },
  { key: "reserve.seven_day", label: "reserve 7 days", reserve: true },
  { key: "budget.five_hour", label: "budget 5 hours" },
  { key: "budget.seven_day", label: "budget 7 days" },
  { key: "models", label: "models" },
  { key: "effort", label: "highest effort" },
  { key: "sessions", label: "turns at once" },
];

const LABEL = 18;

/** Fields of the view: the reserve only on the one for every guest. */
const fieldsOf = (view: LimitsView) => FIELDS.filter((f) => !f.reserve || !view.device);

function windowOf(key: string): keyof LimitValues {
  return key.slice(key.indexOf(".") + 1) as keyof LimitValues;
}

/** A field's value as it is typed: "80", "5", "fake-1, fake-2", "high", "1", or "". */
export function fieldText(list: GuestLimitsList | undefined, device: string | undefined, key: string): string {
  const rule: GuestRule | undefined = device ? list?.devices[device] : list?.general;
  if (key.startsWith("reserve.")) return String(list?.reserve?.[windowOf(key)] ?? "");
  if (key.startsWith("budget.")) return String(rule?.budget?.[windowOf(key)] ?? "");
  if (key === "models") return rule?.models?.join(", ") ?? "";
  if (key === "effort") return rule?.effort ?? "";
  return String(rule?.sessions ?? "");
}

function shown(key: string, text: string): string {
  if (key.startsWith("reserve.")) return `${text}%`;
  if (key.startsWith("budget.")) return `$${text}`;
  return text;
}

/** One line for the devices screen: what is set for every guest, or for one. */
export function limitsSummary(list: GuestLimitsList | undefined, device?: string): Line {
  const parts = FIELDS.filter((f) => !f.reserve || !device).flatMap((f) => {
    const text = fieldText(list, device, f.key);
    return text ? [`${f.label} ${shown(f.key, text)}`] : [];
  });
  if (!parts.length) return [{ text: device ? "" : "not set", style: { fg: "textMute" } }];
  return [{ text: parts.join("   "), style: { fg: "textDim" } }];
}

export function startLimits(state: State, device?: Device) {
  state.devicesView!.limits = { ...(device ? { device: device.id, name: device.name } : {}), selected: 0 };
}

/** The request that saves `key` as `text`, the rest of the rule kept. Throws on a value that cannot be one. */
export function limitsEdit(list: GuestLimitsList | undefined, device: string | undefined, key: string, text: string) {
  const value = text.trim();
  const number = () => {
    const n = Number(value.replace(/^\$|%$/g, ""));
    if (!Number.isFinite(n) || n < 0) throw new Error(`${value} is not a number`);
    return n;
  };
  if (key.startsWith("reserve.")) {
    const reserve: LimitValues = { ...list?.reserve };
    if (value) reserve[windowOf(key)] = number();
    else delete reserve[windowOf(key)];
    return { type: "set_guest_limits" as const, reserve };
  }
  const rule: GuestRule = structuredClone((device ? list?.devices[device] : list?.general) ?? {});
  if (key.startsWith("budget.")) {
    const budget: LimitValues = { ...rule.budget };
    if (value) budget[windowOf(key)] = number();
    else delete budget[windowOf(key)];
    if (Object.keys(budget).length) rule.budget = budget;
    else delete rule.budget;
  } else if (key === "models") {
    const models = value.split(/[\s,]+/).filter(Boolean);
    if (models.length) rule.models = models;
    else delete rule.models;
  } else if (key === "effort") {
    if (value) rule.effort = value;
    else delete rule.effort;
  } else if (value) {
    rule.sessions = number();
  } else {
    delete rule.sessions;
  }
  return { type: "set_guest_limits" as const, ...(device ? { device } : {}), rule };
}

/** Enter types a value or saves it, the clear key empties one, escape goes back. */
export function limitsKey(state: State, key: Key, actions: string[], effects: Effect[]): boolean {
  const devices = state.devicesView!;
  const view = devices.limits!;
  const fields = fieldsOf(view);
  const field = fields[view.selected]!;
  if (view.editor) {
    if (key.name === "escape" || actions.includes("cancel")) {
      view.editor = undefined;
    } else if (key.name === "enter" || actions.includes("send")) {
      save(state, field.key, view.editor.text, effects);
      view.editor = undefined;
    } else {
      const next = editLine(view.editor, key, actions as never);
      if (next) view.editor = next;
    }
    return true;
  }
  if (key.name === "escape" || actions.includes("devices")) {
    devices.limits = undefined;
  } else if (actions.includes("up")) {
    view.selected = Math.max(0, view.selected - 1);
  } else if (actions.includes("down")) {
    view.selected = Math.min(fields.length - 1, view.selected + 1);
  } else if (key.name === "enter") {
    const text = fieldText(state.guestLimits, view.device, field.key);
    view.editor = { text, cursor: text.length } satisfies Editor;
  } else if (actions.includes("removeProfile")) {
    save(state, field.key, "", effects);
  }
  return true;
}

function save(state: State, key: string, text: string, effects: Effect[]) {
  const view = state.devicesView!.limits!;
  try {
    effects.push({ kind: "guestLimits", request: limitsEdit(state.guestLimits, view.device, key, text) });
  } catch (error) {
    notice(state, (error as Error).message, "warn", 6000);
  }
}

export function limitsRows(state: State, view: LimitsView): SettingRow[] {
  const { keys } = state.settings;
  const title = view.name ? `Limits for ${view.name}` : "Limits for guests";
  const rows: SettingRow[] = [
    { line: [{ text: title, style: { fg: "accent2", bold: true } }] },
    {
      line: [
        {
          text: view.device ? "  empty - as for every guest" : "  the owner and devices of full access have none",
          style: { fg: "textMute" },
        },
      ],
    },
    { line: [] },
  ];
  fieldsOf(view).forEach((f, i) => {
    const id = `limit.${i}`;
    const head = { text: `  ${f.label.padEnd(LABEL)}`, style: { fg: "text" } };
    if (view.editor && view.selected === i) {
      const after = [{ text: "enter - save   escape - drop", style: { fg: "textMute" } }];
      rows.push({ id, act: { kind: "keys" }, field: { editor: view.editor, after, column: 12 }, line: [head] });
      return;
    }
    const text = fieldText(state.guestLimits, view.device, f.key);
    rows.push({
      id,
      act: { kind: "keys" },
      hint: `enter - edit   ${keys.removeProfile[0] ?? ""} - clear   escape - back`,
      line: [
        head,
        text ? { text: shown(f.key, text), style: { fg: "text" } } : { text: "not set", style: { fg: "textMute" } },
      ],
    });
  });
  return rows;
}

/** Saves one change, then reads them all again for the screen. */
export async function limitsRequest(state: State, c: Connection, effect: Extract<Effect, { kind: "guestLimits" }>) {
  try {
    await c.request(effect.request);
    state.guestLimits = await c.request({ type: "list_guest_limits" });
    notice(state, "limits saved", "textDim", 3000);
  } catch (error) {
    notice(state, (error as Error).message, "warn", 8000);
  }
}
