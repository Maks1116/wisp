import type { State } from "../state.ts";
import type { SettingRow } from "./settings.ts";
import { LABEL } from "./settings.ts";

/** Said on whatever a client elsewhere cannot do, since it touches the core's machine. */
export const AT_MACHINE = "only at the core's machine";

/**
 * The core's listener for devices elsewhere: whether it listens and where, why not, and the key a
 * device pins. Its switches are the core machine's business, so elsewhere they are only shown.
 */
export function remoteRows(state: State): SettingRow[] {
  const remote = state.settingsView?.info?.remote;
  if (!remote) return [];
  const local = state.local;
  const line = (name: string, text: string, fg = "text") => [
    { text: "  " + name.padEnd(LABEL - 2), style: { fg: "textDim" } },
    { text, style: { fg } },
  ];
  const rows: SettingRow[] = [{ line: [] }, { line: [{ text: "Remote", style: { fg: "accent2", bold: true } }] }];
  const on = remote.listen !== undefined;
  const state_ = remote.listening ? `on, listening on ${remote.address ?? remote.listen}` : on ? `on, but not listening on ${remote.listen}` : "off";
  rows.push({
    id: "remote.access",
    ...(local ? { act: { kind: "listen", on } as const, hint: on ? "enter turns it off" : "enter asks for the address to listen on" } : { hint: AT_MACHINE }),
    line: line("remote access", state_, remote.listening ? "success" : "textDim"),
  });
  rows.push({ line: line("", "anyone who reaches the address can ask to pair, and a paired device runs commands here", "textMute") });
  const input = state.settingsView?.input?.id === "remote.listen" ? state.settingsView.input : undefined;
  if (input)
    rows.push({ id: "remote.listen", act: { kind: "listen", on: false }, cursor: LABEL + input.editor.cursor, hint: "enter listens there, escape drops it", line: line("listen", input.editor.text) });
  const relay = remote.relay;
  const relayText = !relay ? "none" : relay.connected ? `${relay.url}, connected` : `${relay.url}, not connected${relay.problem ? `: ${relay.problem}` : ""}`;
  rows.push({
    id: "remote.relay",
    ...(local ? { act: { kind: "relay" } as const, hint: "enter sets the relay's wss:// address, empty removes it" } : { hint: AT_MACHINE }),
    copy: relay?.url,
    line: line("relay", relayText, !relay ? "textDim" : relay.connected ? "success" : "warn"),
  });
  const relayInput = state.settingsView?.input?.id === "remote.relayUrl" ? state.settingsView.input : undefined;
  if (relayInput)
    rows.push({ id: "remote.relayUrl", act: { kind: "relay" }, cursor: LABEL + relayInput.editor.cursor, hint: "enter keeps it, escape drops it", line: line("relay", relayInput.editor.text) });
  if (remote.problem) rows.push({ id: "remote.problem", copy: remote.problem, line: line("", remote.problem, "warn") });
  if (remote.key) rows.push({ id: "remote.key", about: true, act: { kind: "copy", text: remote.key }, copy: remote.key, line: line("core key", remote.key, "textDim") });
  else rows.push({ line: line("core key", "made when remote access first starts", "textMute") });
  const email = remote.showEmail ? "on" : "off";
  rows.push(
    local
      ? { id: "remote.showEmail", act: { kind: "set", table: "remote", key: "showEmail", values: [false, true], now: remote.showEmail }, copy: email, hint: "devices elsewhere see account emails when on", line: line("showEmail", email) }
      : { id: "remote.showEmail", copy: email, hint: AT_MACHINE, line: line("showEmail", `${email}   ${AT_MACHINE}`) },
  );
  rows.push({ id: "remote.devices", act: { kind: "devices" }, hint: "enter opens them", line: line("devices", "paired devices, waiting ones, and pairing tickets") });
  return rows;
}

/** Where remote access listens when it is first turned on: every interface, on wisp's port. */
export const LISTEN_DEFAULT = "0.0.0.0:7420";
