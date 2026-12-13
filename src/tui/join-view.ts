// The way in for a newcomer: join with an invite, use Claude here, or quit. The first-run screen
// and /join show the same view, so its rows and keys live here, apart from how they are run.
import { decodeTicket } from "../wire/pairing.ts";
import * as ed from "./editor.ts";
import type { Grid, Line } from "./grid.ts";
import type { Input, Key } from "./keys.ts";
import { truncate } from "./text.ts";

export type JoinChoice = "join" | "local" | "quit";

export type JoinView = {
  /** The first-run screen, with no client behind it. Otherwise /join inside the client. */
  alone: boolean;
  /** Whether a core can run here: not on Windows yet. */
  local: boolean;
  selected: JoinChoice;
  step: "choose" | "ticket" | "pairing" | "lend";
  editor: ed.Editor;
  error?: string;
  cwd: string;
  /** The core just paired with, by the name it is kept under. */
  core?: string;
  /** The core lets this device use only the folder it lends: lending is what joining is for. */
  own?: boolean;
  /** Lending this folder to a core already paired, from inside the client: no joining shown. */
  here?: boolean;
};

export type JoinOutcome = { kind: "pair"; ticket: string } | { kind: "local" } | { kind: "quit" } | { kind: "close" } | { kind: "lend"; lend: boolean };

export const joinView = (alone: boolean, local: boolean, cwd: string): JoinView => ({ alone, local, selected: "join", step: "choose", editor: ed.emptyEditor(), cwd });

const choices = (v: JoinView): JoinChoice[] => (v.alone ? (v.local ? ["join", "local", "quit"] : ["join", "quit"]) : ["join"]);

/** Why `text` cannot be sent as an invite, or undefined. */
export function ticketProblem(text: string): string | undefined {
  if (!text) return "paste the invite first: it starts with wisp1:";
  return decodeTicket(text) ? undefined : "that is not an invite: an invite is one line starting with wisp1:";
}

/** A key or a paste on the view. What it asks of the caller, when it asks something. */
export function joinInput(v: JoinView, input: Input): JoinOutcome | undefined {
  if (input.type === "paste") {
    if (v.step === "choose") (v.step = "ticket"), (v.selected = "join");
    if (v.step === "ticket") (v.editor = ed.insert(v.editor, input.text.replace(/\s+/g, ""))), (v.error = undefined);
    return undefined;
  }
  if (input.type !== "key") return undefined;
  const key: Key = input.key;
  if (key.ctrl && key.name === "c") return v.alone ? { kind: "quit" } : { kind: "close" };
  if (v.step === "pairing") return undefined;
  if (v.step === "lend") {
    if (key.name === "y" || key.name === "n") return { kind: "lend", lend: key.name === "y" };
    return key.name === "escape" && !v.alone ? { kind: "close" } : undefined;
  }
  if (v.step === "ticket") {
    if (key.name === "escape") return void ((v.step = "choose"), (v.error = undefined));
    if (key.name === "enter") {
      const ticket = v.editor.text.trim();
      v.error = ticketProblem(ticket);
      if (v.error) return undefined;
      v.step = "pairing";
      return { kind: "pair", ticket };
    }
    if (key.name === "backspace") v.editor = ed.backspace(v.editor);
    else if (key.text && !key.ctrl && !key.alt) v.editor = ed.insert(v.editor, key.text.trim());
    return undefined;
  }
  const list = choices(v);
  const at = Math.max(0, list.indexOf(v.selected));
  if (key.name === "up" || key.name === "down") v.selected = list[(at + (key.name === "up" ? list.length - 1 : 1)) % list.length]!;
  else if (key.name === "escape" && !v.alone) return { kind: "close" };
  else if (key.name === "enter" && v.selected === "join") v.step = "ticket";
  else if (key.name === "enter") return { kind: v.selected === "local" ? "local" : "quit" };
  return undefined;
}

/** The pairing failed: why, on the screen, with the invite kept for another try. */
export function joinFailed(v: JoinView, why: string) {
  v.step = "ticket";
  v.error = why;
}

const LABELS: Record<JoinChoice, string> = { join: "Join with an invite", local: "Use Claude on this machine", quit: "Quit" };

/** The view's lines, and the hint for its footer, `width` cells wide. */
export function joinLines(v: JoinView, width: number): { lines: { line: Line; selected?: boolean; cursor?: number }[]; hint: string } {
  const plain = (text: string, fg = "textDim") => ({ line: [{ text: truncate(text, width, "…"), style: { fg } }] as Line });
  const title = { line: [{ text: "wisp", style: { fg: "accent", bold: true } }] as Line };
  if (v.here) {
    const lines = [title, plain(`Claude on ${v.core} works only in a folder this computer lends, and none is lent now.`), { line: [] }, plain("Lend this folder?", "text"), plain(`  ${v.cwd}`, "text")];
    return { lines, hint: "y - lend this folder   n - not now" };
  }
  const lines: { line: Line; selected?: boolean; cursor?: number }[] = [
    title,
    plain("wisp lets you work with Claude, a coding agent, from this terminal."),
    plain("Claude runs on this computer, or on another one that sends you an invite."),
    { line: [] },
  ];
  for (const c of choices(v)) {
    lines.push({ line: [{ text: `  ${LABELS[c]}`, style: { fg: "text" } }], selected: v.selected === c && v.step === "choose" });
    if (c !== "join" || v.step === "choose") continue;
    if (v.step === "ticket") {
      const shown = truncate(v.editor.text, Math.max(8, width - 8), "…");
      lines.push({ line: [{ text: "    › ", style: { fg: "accent" } }, { text: shown || "paste the invite here", style: { fg: shown ? "text" : "textMute" } }], cursor: 6 + Math.min(v.editor.cursor, shown.length) });
    }
    if (v.step === "pairing") lines.push(plain("    joining, this takes a few seconds", "textMute"));
    if (v.step === "lend") {
      lines.push(plain(v.own ? `    joined ${v.core ?? ""}. Claude there works only in a folder you lend. Lend this one?` : `    joined ${v.core ?? ""}. Lend it this folder too, so Claude can work on it?`, "success"));
      lines.push(plain(`    ${v.cwd}`, "text"));
    }
    if (v.error) lines.push(plain(`    ${v.error}`, "warn"));
  }
  if (v.alone && !v.local) lines.push({ line: [] }, plain("wisp cannot run Claude on Windows yet, so join a computer that does.", "textMute"));
  const hint =
    v.step === "ticket" ? "enter - join   escape - back" : v.step === "lend" ? `y - lend it   n - ${v.own ? "not now" : "just connect"}` : v.step === "pairing" ? "" : `enter - choose${v.alone ? "   ctrl+c - quit" : "   escape - back"}`;
  return { lines, hint };
}

/** Draws the view in `pane`, its hint on the last row. */
export function drawJoin(v: JoinView, grid: Grid, pane: { x: number; y: number; width: number; height: number }, note?: { text: string; role: string }) {
  const { lines, hint } = joinLines(v, pane.width);
  if (note && !v.alone) lines.push({ line: [] }, { line: [{ text: truncate(note.text, pane.width, "…"), style: { fg: note.role } }] });
  lines.slice(0, pane.height - 1).forEach((l, i) => {
    const y = pane.y + i;
    if (l.selected) {
      grid.fill(pane.x, y, pane.width, 1, { fg: "onAccent", bg: "accent" });
      grid.line(pane.x, y, l.line.map((s) => ({ text: s.text, style: { ...s.style, fg: "onAccent", bg: "accent" } })), pane.x + pane.width);
    } else grid.line(pane.x, y, l.line, pane.x + pane.width);
    if (l.cursor !== undefined) grid.cursor = { x: pane.x + l.cursor, y };
  });
  grid.line(pane.x, pane.y + pane.height - 1, [{ text: hint, style: { fg: "textMute" } }], pane.x + pane.width);
}
