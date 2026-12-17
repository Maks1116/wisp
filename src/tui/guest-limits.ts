// The owner's limits on the devices screen (kb/guest-limits.md): the reserve and the default rule,
// or one device's own rule and, for a device of full access, its switch. Each value is saved alone.

import type { Connection } from "../client/connection.ts";
import type { Device, GuestLimitsList, GuestRule, LimitValues } from "../protocol.ts";
import type { Editor } from "./editor.ts";
import type { Line } from "./grid.ts";
import type { Key } from "./keys.ts";
import { editLine } from "./rename.ts";
import { type Effect, notice, type State } from "./state.ts";
import type { LimitsView } from "./types.ts";
import type { SettingRow } from "./views/settings.ts";

/** `only`: shown in the default list, or on one device. */
type Field = { key: string; label: string; only?: "general" | "device" };

const FIELDS: Field[] = [
  { key: "reserve.five_hour", label: "reserve 5 hours", only: "general" },
  { key: "reserve.seven_day", label: "reserve 7 days", only: "general" },
  { key: "pool.five_hour", label: "pool 5 hours", only: "general" },
  { key: "pool.seven_day", label: "pool 7 days", only: "general" },
  { key: "allowance.five_hour", label: "allowance 5 hours", only: "device" },
  { key: "allowance.seven_day", label: "allowance 7 days", only: "device" },
  { key: "models", label: "models" },
  { key: "effort", label: "highest effort" },
  { key: "sessions", label: "turns at once" },
];

const LABEL = 20;

/** The switch that puts a device of full access under the limits. Not a rule field. */
const LIMITED: Field = { key: "limited", label: "limited", only: "device" };

const fieldsFor = (device: string | undefined) => FIELDS.filter((f) => f.only !== (device ? "general" : "device"));
const deviceOf = (state: State, view: LimitsView) => state.devicesView?.devices?.find((d) => d.id === view.device);

function fieldsOf(state: State, view: LimitsView): Field[] {
  const fields = fieldsFor(view.device);
  const d = deviceOf(state, view);
  return d && d.reach !== "own" ? [LIMITED, ...fields] : fields;
}
const shares = ["pool.", "allowance."];

function windowOf(key: string): keyof LimitValues {
  return key.slice(key.indexOf(".") + 1) as keyof LimitValues;
}

/** A field's value as it is typed: "80", "5", "fake-1, fake-2", "high", "1", or "". */
export function fieldText(list: GuestLimitsList | undefined, device: string | undefined, key: string): string {
  const rule: GuestRule | undefined = device ? list?.devices[device] : list?.general;
  if (key.startsWith("reserve.")) return String(list?.reserve?.[windowOf(key)] ?? "");
  if (key.startsWith("pool.")) return String(rule?.pool?.[windowOf(key)] ?? "");
  if (key.startsWith("allowance.")) return String(rule?.allowance?.[windowOf(key)] ?? "");
  if (key === "models") return rule?.models?.join(", ") ?? "";
  if (key === "effort") return rule?.effort ?? "";
  return String(rule?.sessions ?? "");
}

function shown(key: string, text: string): string {
  if (key.startsWith("reserve.") || shares.some((s) => key.startsWith(s))) return `${text}%`;
  return text;
}

/** One line for the devices screen: what is set by default, or for one device. */
export function limitsSummary(list: GuestLimitsList | undefined, device?: string): Line {
  const parts = fieldsFor(device).flatMap((f) => {
    const text = fieldText(list, device, f.key);
    return text ? [`${f.label} ${shown(f.key, text)}`] : [];
  });
  if (!parts.length) return [{ text: device ? "" : "not set", style: { fg: "textMute" } }];
  return [{ text: parts.join("   "), style: { fg: "textDim" } }];
}

export function startLimits(state: State, device?: Pick<Device, "id" | "name">) {
  state.devicesView!.limits = { ...(device ? { device: device.id, name: device.name } : {}), selected: 0 };
}

/** The request that saves `key` as `text`, the rest of the rule kept. Throws on a value that cannot be one. */
export function limitsEdit(list: GuestLimitsList | undefined, device: string | undefined, key: string, text: string) {
  const value = text.trim();
  const number = () => {
    const n = Number(value.replace(/%$/, ""));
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
  const share = shares.find((s) => key.startsWith(s));
  if (share) {
    const name = share === "pool." ? "pool" : "allowance";
    const values: LimitValues = { ...rule[name] };
    if (value) values[windowOf(key)] = number();
    else delete values[windowOf(key)];
    if (Object.keys(values).length) rule[name] = values;
    else delete rule[name];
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
  const fields = fieldsOf(state, view);
  const field = fields[view.selected]!;
  const d = deviceOf(state, view);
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
  } else if (field === LIMITED && d && (key.name === "enter" || actions.includes("removeProfile"))) {
    const limited = key.name === "enter" ? !d.limited : false;
    effects.push({ kind: "device", request: { type: "set_device", device: d.id, limited } });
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
  const title = view.name ? `Limits for ${view.name}` : "Default limits";
  const rows: SettingRow[] = [
    { line: [{ text: title, style: { fg: "accent2", bold: true } }] },
    {
      line: [
        {
          text: view.device ? "  empty - as by default" : "  for guests and limited devices",
          style: { fg: "textMute" },
        },
      ],
    },
    { line: [] },
  ];
  const d = deviceOf(state, view);
  fieldsOf(state, view).forEach((f, i) => {
    const id = `limit.${i}`;
    const head = { text: `  ${f.label.padEnd(LABEL)}`, style: { fg: "text" } };
    if (f === LIMITED) {
      const on = d?.limited === true;
      const hint = `enter - ${on ? "turn off" : "turn on"}   escape - back`;
      rows.push({ id, act: { kind: "keys" }, hint, line: [head, { text: on ? "on" : "off", style: { fg: "text" } }] });
      return;
    }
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
