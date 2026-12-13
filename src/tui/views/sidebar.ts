import { isOwn } from "../reach.ts";
import { homedir } from "node:os";
import { computers, samePlace, shortPath, type Computer, type Place } from "../../client/places.ts";
import type { SessionId, SessionInfo } from "../../protocol.ts";
import type { Editor } from "../editor.ts";
import type { Line, Span } from "../grid.ts";
import { markOf, ordered, titleOf, type State } from "../state.ts";
import { graphemes, truncate, width as textWidth } from "../text.ts";
import { spinner } from "./parts.ts";
import { coreKeys, isCurrent, nameOf, scoped } from "../cores.ts";
import { wrap } from "../inline.ts";
import { shut } from "../pairings.ts";

/**
 * `cursor`: the column of the text cursor, on the row whose title is being edited. `core`: the key
 * of the core the row belongs to. `heading`: a core's heading, which starts a new session there.
 */
export type SidebarRow = { line: Line; session?: SessionId; place?: Place; core?: string; heading?: boolean; cursor?: number };

/**
 * The computers, their folders and the sessions in them. With more than one core, each core's
 * computers come under a heading of its own, the local core first.
 */
export function sidebarRows(state: State, width: number): SidebarRow[] {
  const keys = coreKeys(state);
  if (keys.length === 1) return (shut(state) ? coreHeading(state, state.at, width) : coreRows(state, width, true)).map((r) => ({ ...r, core: state.at }));
  const rows: SidebarRow[] = [];
  for (const key of keys) {
    const each = scoped(state, key);
    if (rows.length) rows.push({ line: [] });
    rows.push(...coreHeading(each, key, width));
    if (!shut(each)) rows.push(...coreRows(each, width, key === state.at).map((r) => ({ ...r, core: key })));
  }
  return rows;
}


/** The core's name, and what is wrong when it is not connected. A refusal says why under it. */
function coreHeading(state: State, key: string, width: number): SidebarRow[] {
  const { glyphs } = state.settings;
  const c = state.connection;
  const wait = Math.max(0, Math.ceil(((c.retryAt ?? state.now) - state.now) / 1000));
  const how =
    c.state === "connecting" ? { text: "connecting", fg: "textMute" }
    : c.state === "lost" ? { text: `lost, again ${wait ? `in ${wait}s` : "now"}`, fg: "warn" }
    : c.state === "refused" ? { text: "refused", fg: "error" }
    : c.state === "removed" ? { text: "removed", fg: "error" }
    : c.state === "waiting" ? { text: "waiting for approval", fg: "warn" }
    : undefined;
  const name = truncate(nameOf(state, key), how ? Math.max(4, width - textWidth(how.text) - 1) : width, glyphs.ellipsis);
  const line: Line = [{ text: name, style: { fg: "text", bold: true } }];
  if (how) line.push({ text: " " + truncate(how.text, width - textWidth(name) - 1, glyphs.ellipsis), style: { fg: how.fg } });
  const used = textWidth(line.map((s) => s.text).join(""));
  if (used + 2 <= width) line.push({ text: " " + glyphs.rule.repeat(width - used - 1), style: { fg: "border" } });
  const rows: SidebarRow[] = [{ line, core: key, heading: true }];
  const reason = (c.state === "refused" || c.state === "lost") && c.reason ? c.reason : "";
  const lines = reason ? wrap([{ text: reason, style: { fg: "textMute" } }], width) : [];
  if (lines.length > 4) {
    const last = lines[3]!.map((s) => s.text).join("");
    lines.splice(3, Infinity, [{ text: textWidth(last) < width ? last + glyphs.ellipsis : truncate(last + " ", width, glyphs.ellipsis), style: { fg: "textMute" } }]);
  }
  for (const line of lines) rows.push({ line, core: key, heading: true });
  return rows;
}

/** The places of one core, as the sidebar and the session keys list them. */
export function placesOf(state: State, here = isCurrent(state)): Computer[] {
  const list = computers({
    core: state.machine || nameOf(state, state.at),
    coreHome: state.home,
    sessions: ordered(state).flatMap((g) => g.sessions),
    workers: state.workers ?? [],
    ...(state.gone ? { gone: state.gone } : {}),
    ...(state.device ? { device: state.device.id } : {}),
    local: state.local,
    ...(state.local ? { openCwd: state.cwd } : {}),
    guest: isOwn(state),
    ...(state.guests ? { guests: state.guests } : {}),
    myHome: homedir(),
  });
  // The next new session's folder is listed even before it is anyone's.
  const next: Place = { ...(state.newWorker ? { worker: state.newWorker } : {}), cwd: state.newCwd };
  const on = list.find((c) => (c.worker ?? "") === (next.worker ?? ""));
  if (here && state.newCwd && on && !on.folders.some((f) => f.cwd === next.cwd)) on.folders.unshift({ cwd: next.cwd, sessions: [] });
  return list;
}

/**
 * One core's computers, each with its folders and the sessions under them. A folder row is where
 * a new session goes once picked. `here`: the core of the open session, whose open one is marked.
 */
function coreRows(state: State, width: number, here: boolean): SidebarRow[] {
  const { glyphs } = state.settings;
  const rows: SidebarRow[] = [];
  const list = placesOf(state, here);
  const many = list.length > 1 || !isOwn(state);
  const chosen: Place | undefined = here && state.open === undefined ? { ...(state.newWorker ? { worker: state.newWorker } : {}), cwd: state.newCwd } : undefined;
  for (const c of list) {
    if (many) {
      if (rows.length) rows.push({ line: [] });
      const tags = [c.here && "here", c.guest && "guest", c.away && "away"].filter(Boolean).join(", ");
      const name = truncate(c.name, Math.max(4, width - (tags ? tags.length + 4 : 0)), glyphs.ellipsis);
      rows.push({ line: [{ text: name, style: { fg: c.away ? "textMute" : "text", bold: true } }, ...(tags ? [{ text: `  (${tags})`, style: { fg: c.away ? "warn" : "textMute" } }] : [])] });
    }
    for (const f of c.folders) {
      const place: Place = { ...(c.worker ? { worker: c.worker } : {}), cwd: f.cwd };
      const picked = samePlace(place, chosen);
      const path = shortPath(f.cwd, c.home, Math.max(5, width - 2));
      rows.push({ line: [{ text: picked ? glyphs.active : " ", style: { fg: "accent" } }, { text: " " + path, style: { fg: picked ? "accent" : "textMute", bold: picked } }], place });
      for (const info of f.sessions) rows.push(sessionRow(state, info, width - 4, here, "    "));
    }
  }
  return rows;
}

function sessionRow(state: State, info: SessionInfo, width: number, here: boolean, pad: string): SidebarRow {
  const { glyphs, strings } = state.settings;
  const active = here && info.id === state.open;
  const mark = markOf(state, info);
  const title = titleOf(state, info);
  const marker = active
    ? { text: glyphs.active, style: { fg: "accent" } }
    : mark === "working"
      ? { text: spinner(glyphs, state.now), style: { fg: "accent" } }
      : mark === "waiting"
        ? { text: glyphs.waiting, style: { fg: "warn", bold: true } }
        : mark === "failed"
          ? { text: glyphs.failed, style: { fg: "error", bold: true } }
          : { text: " " };
  const fg = !title ? "textMute" : active ? "accent" : mark === "waiting" ? "warn" : mark === "failed" ? "error" : "textDim";
  const lead = { text: pad };
  if (here && state.renaming?.session === info.id) {
    const r = renameRow(state.renaming.editor, marker, width);
    return { line: [lead, ...r.line], cursor: pad.length + (r.cursor ?? 0), session: info.id };
  }
  if (here && state.deleting === info.id) return { line: [lead, marker, { text: " " + truncate("delete? y/n", width - 2, glyphs.ellipsis), style: { fg: "warn", bold: true } }], session: info.id };
  const tail = active && mark !== "idle" ? (mark === "working" ? spinner(glyphs, state.now) : mark === "waiting" ? glyphs.waiting : glyphs.failed) : "";
  const room = width - 2 - (tail ? 2 : 0);
  const line: Line = [lead, marker, { text: " " + truncate((title || strings.untitled).replace(/\s+/g, " "), room, glyphs.ellipsis), style: { fg: info.archived && !active ? "textMute" : fg } }];
  if (tail) line.push({ text: " " + tail, style: { fg: mark === "working" ? "accent" : mark === "waiting" ? "warn" : "error" } });
  return { line, session: info.id };
}

/** The title being edited: the part around the cursor that fits, underlined, with the cursor in it. */
function renameRow(editor: Editor, marker: Span, width: number): Omit<SidebarRow, "session"> {
  const room = Math.max(1, width - 3);
  const gs = graphemes(editor.text);
  let at = 0;
  let index = 0;
  while (at < editor.cursor && index < gs.length) at += gs[index++]!.length;
  let start = 0;
  while (textWidth(gs.slice(start, index).join("")) > room - 1) start++;
  let end = index;
  while (end < gs.length && textWidth(gs.slice(start, end + 1).join("")) <= room) end++;
  const shown = gs.slice(start, end).join("");
  return {
    line: [marker, { text: " " }, { text: shown, style: { fg: "text", underline: true } }],
    cursor: textWidth(marker.text) + 1 + textWidth(gs.slice(start, index).join("")),
  };
}

/** The first row shown, so that the open session stays in view. */
export function sidebarTop(rows: SidebarRow[], state: State, height: number): number {
  const open = state.open;
  const chosen = { ...(state.newWorker ? { worker: state.newWorker } : {}), cwd: state.newCwd };
  const at = rows.findIndex((r) => r.core === state.at && (open === undefined ? samePlace(r.place, chosen) : r.session === open));
  if (at < height || rows.length <= height) return 0;
  return Math.min(at - Math.floor(height / 2), rows.length - height);
}
