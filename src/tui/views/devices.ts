import { inviteRows } from "../invite.ts";
import { decodeTicket, encodeTicket } from "../../wire/pairing.ts";
import { nameOf, whose } from "../cores.ts";
import { introduceRows } from "../introduce.ts";
import { pairingRows } from "../pairings.ts";
import { groupCode } from "../../client/channel.ts";
import type { Device, PendingDevice } from "../../protocol.ts";
import type { Grid, Line } from "../grid.ts";
import type { State } from "../state.ts";
import { width } from "../text.ts";
import { qrLines } from "./qr.ts";
import { drawRows, LABEL, type SettingRow } from "./settings.ts";

const heading = (text: string): SettingRow => ({ line: [{ text, style: { fg: "accent2", bold: true } }] });
const blank = (): SettingRow => ({ line: [] });

/** "3 min ago", "2 h ago", or the date for anything older than a day. */
export function ago(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(at).toISOString().slice(0, 10);
}

/** Minutes and seconds left, as `4:07`. */
export function left(until: number, now: number): string {
  const s = Math.max(0, Math.ceil((until - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * The devices screen: the computers this device is connected to, then, where this client may manage
 * them, the devices that can reach this computer, those waiting with their codes, and the ticket
 * rows. Or the ticket itself. Each part shows only when it has rows.
 */
export function deviceRows(state: State): SettingRow[] {
  const view = state.devicesView!;
  if (view.ticket) return ticketRows(state);
  if (view.introduce) return introduceRows(state, view.introduce);
  const mine = pairingRows(state);
  if (view.unmanaged || (!view.devices && !view.error && !state.local && mine.length)) return mine.length ? mine : [heading("Devices"), { line: [{ text: "  nothing to show here", style: { fg: "textMute" } }] }];
  return [...mine, ...(mine.length ? [blank()] : []), ...reachRows(state, !mine.length)];
}

/** The devices that can reach this computer, as the computer lists them to a client that may manage them. */
function reachRows(state: State, withJoin: boolean): SettingRow[] {
  const view = state.devicesView!;
  const rows: SettingRow[] = [heading(whose(state, "Devices that can reach this computer", "Devices that can reach"))];
  if (view.error) return [...rows, { line: [{ text: `  ${view.error}`, style: { fg: "warn" } }] }];
  if (!view.devices) return [...rows, { line: [{ text: "  loading", style: { fg: "textMute" } }] }];
  if (view.off)
    return [
      ...rows,
      { line: [{ text: "  Remote access is off, so no device can pair or connect.", style: { fg: "textDim" } }] },
      { line: [{ text: "  Turn it on in /settings, under Remote, on the computer that runs Claude.", style: { fg: "textMute" } }] },
      ...view.devices.map((d) => ({ line: [{ text: `  ${d.name}`, style: { fg: "textMute" } }] })),
    ];
  if (!view.devices.length) rows.push({ line: [{ text: "  no device is paired yet", style: { fg: "textMute" } }] });
  if (!state.local && view.devices.length) rows.push({ line: [{ text: `  What a device may do is changed on ${nameOf(state, state.at)}, the computer that runs Claude.`, style: { fg: "textMute" } }] });
  for (const d of view.devices) rows.push(deviceRow(state, d));
  rows.push({ id: "ticket", act: { kind: "keys" }, line: [{ text: `  ${state.settings.glyphs.plus} make a pairing ticket`, style: { fg: "text" } }], hint: "enter - new ticket, for one device within 5 minutes" });
  if (state.local) rows.push({ id: "workerTicket", act: { kind: "keys" }, line: [{ text: `  ${state.settings.glyphs.plus} invite a computer`, style: { fg: "text" } }], hint: "enter - new invite, for one computer within 5 minutes" });
  if (withJoin) rows.push({ id: "join", act: { kind: "keys" }, line: [{ text: `  ${state.settings.glyphs.plus} join another computer with an invite`, style: { fg: "text" } }], hint: "enter - paste an invite someone sent you" });
  const pending = view.pending ?? [];
  if (pending.length) rows.push(blank(), { line: [{ text: "Waiting", style: { fg: "accent2", bold: true } }, { text: "   approve only a device that shows the same code", style: { fg: "textMute" } }] });
  for (const p of pending) rows.push(pendingRow(state, p));
  rows.push(blank(), { line: [{ text: "  A device without a ticket runs wisp pair host:port and waits here with its code.", style: { fg: "textMute" } }] });
  return rows;
}

function named(state: State, id: string, name: string, fg: string): { spans: Line; cursor?: number } {
  const input = state.devicesView!.input?.id === id ? state.devicesView!.input : undefined;
  const text = input ? input.editor.text : name;
  const spans: Line = [{ text: "  " + text + " ".repeat(Math.max(1, LABEL - 2 - width(text))), style: { fg: input ? "text" : fg } }];
  return input ? { spans, cursor: 2 + width(input.editor.text.slice(0, input.editor.cursor)) } : { spans };
}

function deviceRow(state: State, d: Device): SettingRow {
  const { keys } = state.settings;
  const view = state.devicesView!;
  const id = `device.${d.id}`;
  const head = named(state, id, d.name, "text");
  if (view.confirm === d.id) return { id, act: { kind: "keys" }, line: [...head.spans, { text: `revoke ${d.name}? it is cut off at once   y/n`, style: { fg: "warn" } }] };
  if (head.cursor !== undefined) return { id, act: { kind: "keys" }, cursor: head.cursor, line: [...head.spans, { text: "enter - keep   escape - drop", style: { fg: "textMute" } }] };
  const facts = [`added ${ago(d.added, state.now)}`, d.connected ? "connected now" : d.lastSeen ? `seen ${ago(d.lastSeen, state.now)}` : "never seen"];
  const hints = [
    `${keys.relabel[0] ?? ""} - rename`,
    ...(state.local ? [`${keys.toggleApprover[0] ?? ""} - ${d.approver ? "stop approving" : "let approve"}`, `${keys.toggleWorker[0] ?? ""} - ${d.worker ? "stop sharing" : "let share folders"}`, `${keys.toggleReach[0] ?? ""} - ${d.reach === "own" ? "make mine" : "make a guest"}`] : []),
    ...(state.cores.size > 1 ? [`${keys.introduce[0] ?? ""} - let into my other computers`] : []),
    `${keys.removeProfile[0] ?? ""} - revoke`,
  ];
  return {
    id,
    act: { kind: "keys" },
    copy: d.key,
    hint: hints.join("   "),
    line: [
      ...head.spans,
      { text: facts.join("   "), style: { fg: "textDim" } },
      { text: d.reach === "own" ? "   guest" : "   mine", style: { fg: d.reach === "own" ? "accent2" : "textMute" } },
      ...(d.approver ? [{ text: "   approves others", style: { fg: "accent2" } }] : []),
      ...(d.worker ? [{ text: "   shares folders", style: { fg: "textDim" } }] : []),
    ],
  };
}

function pendingRow(state: State, p: PendingDevice): SettingRow {
  const { keys } = state.settings;
  const id = `pending.${p.pending}`;
  const head = named(state, id, p.name ?? "unnamed", "text");
  if (head.cursor !== undefined)
    return { id, act: { kind: "keys" }, cursor: head.cursor, line: [...head.spans, { text: `code ${groupCode(p.code)}   enter - approve   escape - drop`, style: { fg: "textMute" } }] };
  return {
    id,
    act: { kind: "keys" },
    hint: `enter - approve   ${keys.rejectDevice[0] ?? ""} - turn away`,
    line: [
      ...head.spans,
      { text: `code ${groupCode(p.code)}`, style: { fg: "warn", bold: true } },
      { text: `   from ${p.address}   ${left(p.expiresAt, state.now)} left`, style: { fg: "textDim" } },
    ],
  };
}

const RELAYED = /^wss?:\/\/[^/]+\/c\/[0-9a-f]{64}$/;

/**
 * What the QR code holds. With a relay, a link to the web client it serves, `https://<host>/#`
 * and a ticket naming only the relay's address, the one a page from there can dial: a phone's
 * camera opens it and pairs. Without one, the ticket as it is.
 */
export function qrContent(ticket: string): { text: string; host?: string } {
  const t = decodeTicket(ticket);
  const relayed = t?.addresses.find((a) => RELAYED.test(a));
  if (!t || !relayed) return { text: ticket };
  const url = new URL(relayed);
  return { text: `${url.protocol === "wss:" ? "https" : "http"}://${url.host}/#${encodeTicket({ ...t, addresses: [relayed] })}`, host: url.host };
}

/** The ticket as a QR code to scan and as text to copy, with the time it has left. */
function ticketRows(state: State): SettingRow[] {
  const { text, expiresAt, worker, reach } = state.devicesView!.ticket!;
  if (worker) return inviteRows(state, text, expiresAt, reach);
  const gone = expiresAt <= state.now;
  const rows: SettingRow[] = [
    { line: [{ text: "Pairing ticket", style: { fg: "accent2", bold: true } }, { text: gone ? "   expired: make a new one" : `   expires in ${left(expiresAt, state.now)}`, style: { fg: gone ? "warn" : "textDim" } }] },
  ];
  const qr = qrContent(text);
  for (const line of qrLines(qr.text)) rows.push({ line: [{ text: "  " }, ...line] });
  if (qr.host) rows.push({ line: [{ text: `  A phone's camera opens this at ${qr.host} and pairs the phone.`, style: { fg: "textDim" } }] });
  rows.push({ line: [{ text: "  For wisp pair on another machine:", style: { fg: "textDim" } }] });
  const room = Math.max(20, state.size.width - 6);
  for (let at = 0; at < text.length; at += room) rows.push({ copy: text, line: [{ text: `  ${text.slice(at, at + room)}`, style: { fg: "text" } }] });
  return rows;
}

export function devicesTop(state: State, rows: SettingRow[], height: number): number {
  return Math.max(0, Math.min(state.devicesView!.top, rows.length - height));
}

function selectedRow(state: State): string | undefined {
  const view = state.devicesView!;
  if (view.introduce) return `intro.${view.introduce.rows[view.introduce.selected]?.key}`;
  return view.ticket ? undefined : view.selected;
}

export function drawDevices(state: State, grid: Grid, pane: { x: number; y: number; width: number; height: number }) {
  const rows = deviceRows(state);
  drawRows(state, grid, pane, rows, devicesTop(state, rows, pane.height), selectedRow(state));
}
