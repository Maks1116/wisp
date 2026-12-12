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
  const line = (name: string, text: string, fg = "text") => [
    { text: "  " + name.padEnd(LABEL - 2), style: { fg: "textDim" } },
    { text, style: { fg } },
  ];
  const rows: SettingRow[] = [{ line: [] }, { line: [{ text: "Remote", style: { fg: "accent2", bold: true } }] }];
  const where = remote.listening ? `on ${remote.listen ?? ""}`.trimEnd() : remote.listen ? `not on ${remote.listen}` : "no, [remote] listen is not set";
  rows.push({ id: "remote.listening", copy: remote.listen, line: line("listening", where, remote.listening ? "success" : "textDim") });
  if (remote.problem) rows.push({ id: "remote.problem", copy: remote.problem, line: line("", remote.problem, "warn") });
  rows.push({ id: "remote.key", about: true, act: { kind: "copy", text: remote.key }, copy: remote.key, line: line("core key", remote.key, "textDim") });
  const email = remote.showEmail ? "on" : "off";
  rows.push(
    state.local
      ? { id: "remote.showEmail", act: { kind: "set", table: "remote", key: "showEmail", values: [false, true], now: remote.showEmail }, copy: email, hint: "devices elsewhere see account emails when on", line: line("showEmail", email) }
      : { id: "remote.showEmail", copy: email, hint: AT_MACHINE, line: line("showEmail", `${email}   ${AT_MACHINE}`) },
  );
  return rows;
}
