import type { Item } from "../client/transcript.ts";
import type { Action } from "./defaults.ts";
import * as ed from "./editor.ts";
import { chord, key, type Input, type Key } from "./keys.ts";
import { copy, menuKey } from "./menu.ts";
import { onMouse } from "./mouse.ts";
import { actMore } from "./commands.ts";
import { syncMention } from "./mentions.ts";
import { WISP_COMMANDS, openPanel, panelKey, syncSlash } from "./panel.ts";
import { queueOf, takeBack } from "./queue.ts";
import { deleteKey } from "./sessions.ts";
import { openSettings, settingsKey } from "./settings-screen.ts";
import { renameKey, startRename } from "./rename.ts";
import { notice, openQuestion, openView, ordered, running, type Effect, type State } from "./state.ts";
import { current, type Target } from "./targets.ts";
import { geometry, helpLayout, helpPane, transcriptWindow } from "./views/frame.ts";

/** Applies a key, paste or click to the state and says what the runtime must do. */
export function handle(state: State, input: Input): Effect[] {
  if (input.type === "key") return onKey(state, input.key);
  if (input.type === "paste") {
    if (state.menu || state.help || state.settingsView) return [];
    if (state.renaming) state.renaming.editor = ed.insert(state.renaming.editor, input.text.replace(/[\x00-\x1f\x7f]+/g, " "));
    else if (!openQuestion(openView(state))) state.editor = ed.insert(state.editor, input.text.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ""));
    const effects: Effect[] = [];
    syncSlash(state, effects);
    syncMention(state, effects);
    return effects;
  }
  if (input.type === "mouse") return onMouse(state, input);
  return [];
}

function onKey(state: State, key: Key): Effect[] {
  if (state.menu) return menuKey(state, key, act);
  if (state.renaming) return renameKey(state, key);
  if (state.deleting) return deleteKey(state, key);
  if (state.help) {
    const actions = state.settings.bindings.get(chord(key)) ?? [];
    const g = geometry(state);
    const page = Math.max(1, helpLayout(state, helpPane(state, g)).visible - 1);
    const by = actions.includes("scrollUp") || actions.includes("up") ? -1 : actions.includes("scrollDown") || actions.includes("down") ? 1 : actions.includes("pageUp") ? -page : actions.includes("pageDown") ? page : 0;
    if (by) scrollHelp(state, by);
    else state.help = false;
    return [];
  }
  const effects: Effect[] = [];
  if (state.panel && panelKey(state, key, (action, out) => act(state, action, current(state, action), out), effects)) return effects;
  if (state.settingsView && !state.panel && settingsKey(state, key, effects)) return effects;
  typed(state, key, effects);
  syncSlash(state, effects);
  syncMention(state, effects);
  return effects;
}

function typed(state: State, key: Key, effects: Effect[]) {
  for (const action of state.settings.bindings.get(chord(key)) ?? []) if (perform(state, action, key, effects)) return;
  if (key.text && !key.ctrl && !key.alt && !key.super && !openQuestion(openView(state))) {
    state.editor = ed.insert(state.editor, key.text);
    state.quitArmed = undefined;
  }
}

/** An action on a given target: from a menu row, or from a key with the current item as target. */
export function act(state: State, action: Action, target: Target, effects: Effect[]) {
  if (actMore(state, action, target, effects)) return;
  const view = openView(state);
  switch (action) {
    case "expand":
    case "showAll":
      if (target.kind !== "tool" || !view) return;
      if (action === "showAll") view.expanded.add(target.call), view.full.add(target.call);
      else if (view.expanded.delete(target.call)) view.full.delete(target.call);
      else view.expanded.add(target.call);
      return;
    case "copyInput":
    case "copyOutput":
    case "copyText":
    case "copyCode":
    case "copyPath":
      return copy(state, action, target, effects);
    case "openFile":
      if (target.kind === "image") effects.push({ kind: "openFile", path: target.path });
      return;
    case "openSession":
      if (target.kind === "session") open(state, target.session, effects);
      return;
    case "rename":
      if (target.kind === "session") startRename(state, target.session);
      return;
  }
  perform(state, action, key(""), effects);
}

function perform(state: State, action: Action, key: Key, effects: Effect[]): boolean {
  const view = openView(state);
  const question = openQuestion(view);
  const typing = key.text !== undefined && !key.ctrl && !key.alt;
  const { keys } = state.settings;
  if (action !== "quit") state.quitArmed = undefined;
  switch (action) {
    case "answerAllow":
    case "answerAlways":
    case "answerReject": {
      if (!question || state.open === undefined) return false;
      const kind = action === "answerAllow" ? "allow" : action === "answerAlways" ? "allow_always" : "reject";
      const choice = question.choices.find((c) => c.kind === kind);
      if (!choice) return typing;
      effects.push({ kind: "answer", session: state.open, ask: question.ask, choice: choice.id });
      return true;
    }
    case "suspend":
      effects.push({ kind: "suspend" });
      return true;
    case "settings":
      if (typing && state.editor.text) return false;
      openSettings(state, effects);
      return true;
    case "help":
      if (typing && state.editor.text) return false;
      state.help = true;
      state.helpTop = 0;
      return true;
    case "send": {
      if (question) return false;
      const text = state.editor.text;
      if (!text.trim()) return true;
      const own = WISP_COMMANDS.find((c) => c.name === text.trim());
      if (own) {
        state.editor = ed.emptyEditor();
        act(state, own.action, current(state, own.action), effects);
        return true;
      }
      if (state.connection.state === "lost") return notice(state, "not connected to the core", "warn", 4000, "your text is kept"), true;
      effects.push({ kind: "prompt", session: state.open, cwd: state.newCwd, text });
      state.editor = ed.emptyEditor();
      if (view) {
        view.history = undefined;
        view.scroll.follow = true;
      }
      return true;
    }
    case "cancel":
      if (running(view) && state.open !== undefined) {
        effects.push({ kind: "cancel", session: state.open });
        notice(state, "cancelling");
      } else state.editor = ed.emptyEditor();
      return true;
    case "quit":
      if (state.quitArmed !== undefined && state.now - state.quitArmed < 1000) effects.push({ kind: "quit" });
      else {
        state.quitArmed = state.now;
        notice(state, `${keys.quit[0] ?? ""} again to quit`, "textDim", 1000, "the core keeps running");
      }
      return true;
    case "quitIfEmpty":
      if (state.editor.text) return false;
      effects.push({ kind: "quit" });
      return true;
    case "newSession":
      state.newCwd = view?.transcript.cwd || state.cwd;
      state.open = undefined;
      return true;
    case "clearSession":
      if (state.open === undefined) return perform(state, "newSession", key, effects);
      effects.push({ kind: "create", cwd: view?.transcript.cwd || state.cwd, like: state.open });
      return true;
    case "nextSession":
    case "previousSession": {
      const ids = ordered(state).flatMap((g) => g.sessions.map((s) => s.id));
      if (!ids.length) return true;
      const at = state.open === undefined ? -1 : ids.indexOf(state.open);
      const next = ids[(at + (action === "nextSession" ? 1 : ids.length - (at === -1 ? 0 : 1))) % ids.length]!;
      return open(state, next, effects);
    }
    case "toggleSidebar":
      state.sidebar = !state.sidebar;
      return true;
    case "modelPicker":
    case "modePicker":
    case "profilePicker":
      if (typing && state.editor.text) return false;
      openPanel(state, action === "modelPicker" ? "model" : action === "modePicker" ? "mode" : "profile", effects);
      return true;
    case "cycleMode":
      if (question) return false;
      effects.push({ kind: "cycleMode" });
      return true;
    case "archive":
    case "unarchive":
    case "deleteSession":
    case "toggleArchived":
    case "runQueue":
    case "changes":
      act(state, action, current(state, action), effects);
      return true;
    case "showAll":
    case "copyInput":
    case "copyOutput":
    case "copyText":
    case "copyCode":
    case "rename":
      if (typing && state.editor.text) return false;
      act(state, action, current(state, action), effects);
      return true;
    case "fold": {
      if (!view) return true;
      const last = lastParent(view.transcript.turns.flatMap((t) => t.items));
      if (last) toggle(view.folded, last);
      return true;
    }
    case "expand": {
      if (!view) return true;
      const last = lastTool(view.transcript.turns.flatMap((t) => t.items));
      if (!last) return true;
      const capped = transcriptWindow(state, geometry(state)).rows.some((r) => r.target === `full:${last}`);
      if (!view.expanded.has(last)) view.expanded.add(last);
      else if (capped) view.full.add(last);
      else {
        view.expanded.delete(last);
        view.full.delete(last);
      }
      return true;
    }
    case "scrollUp":
    case "scrollDown":
    case "pageUp":
    case "pageDown":
    case "top":
    case "bottom": {
      const page = Math.max(1, geometry(state).pane.height - 2);
      const by = { scrollUp: -1, scrollDown: 1, pageUp: -page, pageDown: page, top: -Infinity, bottom: Infinity }[action];
      scroll(state, by);
      return true;
    }
  }
  if (question) return typing;
  switch (action) {
    case "newline":
      state.editor = ed.insert(state.editor, "\n");
      return true;
    case "left":
      return edit(state, ed.left);
    case "right":
      return edit(state, ed.right);
    case "wordLeft":
      return edit(state, ed.wordLeft);
    case "wordRight":
      return edit(state, ed.wordRight);
    case "lineStart":
      return edit(state, ed.lineStart);
    case "lineEnd":
      return edit(state, ed.lineEnd);
    case "backspace":
      return edit(state, ed.backspace);
    case "deleteChar":
      return edit(state, ed.del);
    case "deleteWordBack":
      return edit(state, ed.deleteWordBack);
    case "deleteToStart":
      return edit(state, ed.deleteToStart);
    case "deleteToEnd":
      return edit(state, ed.deleteToEnd);
    case "up":
    case "down": {
      const newest = queueOf(state).at(-1);
      if (action === "up" && newest && !state.editor.text) return takeBack(state, newest, effects), true;
      return vertical(state, action === "up" ? -1 : 1);
    }
  }
  return false;
}

function edit(state: State, op: (e: ed.Editor) => ed.Editor): boolean {
  state.editor = op(state.editor);
  return true;
}

function vertical(state: State, dir: -1 | 1): boolean {
  const moved = ed.vertical(state.editor, Math.max(1, geometry(state).prompt.width - Bun.stringWidth(state.settings.glyphs.prompt) - 1), dir);
  if (moved) return edit(state, () => moved);
  const view = openView(state);
  if (!view) return true;
  const prompts = view.transcript.turns.filter((t) => t.by.kind === "user" && t.by.name === state.me).map((t) => t.prompt);
  const history = view.history ?? { at: prompts.length, draft: state.editor };
  const at = history.at + dir;
  if (at < 0 || at > prompts.length) return true;
  if (at === prompts.length) {
    state.editor = history.draft;
    view.history = undefined;
    return true;
  }
  view.history = { at, draft: history.draft };
  const text = prompts[at]!;
  state.editor = { text, cursor: dir < 0 ? 0 : text.length };
  return true;
}

export function scroll(state: State, by: number) {
  const view = openView(state);
  if (!view) return;
  const { rows, top } = transcriptWindow(state, geometry(state));
  const bottom = Math.max(0, rows.length - geometry(state).pane.height);
  const next = Math.max(0, Math.min(bottom, top + by));
  view.scroll = { follow: next >= bottom, top: next, seen: rows.length };
}

export function open(state: State, session: string, effects: Effect[]): boolean {
  state.open = session;
  state.sidebarTop = undefined;
  effects.push({ kind: "open", session });
  return true;
}

function lastParent(items: Item[]): string | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (item.kind === "tool" && item.children.length) return item.call;
  }
  return undefined;
}

export function scrollHelp(state: State, by: number) {
  const { perColumn, visible } = helpLayout(state, helpPane(state, geometry(state)));
  state.helpTop = Math.max(0, Math.min(perColumn - visible, state.helpTop + by));
}

function lastTool(items: Item[]): string | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (item.kind !== "tool") continue;
    return lastTool(item.children) ?? item.call;
  }
  return undefined;
}

export function toggle(set: Set<string>, id: string) {
  if (set.has(id)) set.delete(id);
  else set.add(id);
}
