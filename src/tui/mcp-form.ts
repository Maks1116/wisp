// The /mcp panel's add form: a name, a command or URL (or one server's pasted JSON), then
// `KEY=value` or `Name: value` lines. Values typed here stay on this computer (kb/worker-mcp.md).
import { type McpDef, nameProblem, parseServer } from "../worker/mcp-edit.ts";
import * as ed from "./editor.ts";
import { fieldView } from "./field.ts";
import type { Line } from "./grid.ts";
import { chord, type Key } from "./keys.ts";
import { EDITS } from "./rename.ts";
import type { Effect, State } from "./state.ts";

export type McpForm = {
  step: "name" | "server" | "extra";
  name: string;
  server: string;
  extra: string[];
  field: ed.Editor;
  problem?: string;
};

const LABEL = 10;

export const newForm = (): McpForm => ({ step: "name", name: "", server: "", extra: [], field: ed.emptyEditor() });

const isUrl = (f: McpForm) => /^\s*https?:\/\//.test(f.server);

/** Keys while the form is open. Enter moves on or saves, escape drops it. */
export function formKey(state: State, key: Key, taken: string[], effects: Effect[]): void {
  const panel = state.panel!;
  const form = panel.mcp!.form!;
  const actions = state.settings.bindings.get(chord(key)) ?? [];
  if (actions.includes("cancel")) {
    panel.mcp!.form = undefined;
    return;
  }
  if (!actions.includes("send")) {
    const edit = actions.map((a) => EDITS[a]).find(Boolean);
    if (edit) form.field = edit(form.field);
    else if (key.text && !key.ctrl && !key.alt && !key.super) form.field = ed.insert(form.field, key.text);
    return;
  }
  const text = form.field.text.trim();
  form.problem = undefined;
  if (form.step === "name") {
    form.problem = nameProblem(text, taken);
    if (form.problem) return;
    form.name = text;
    form.step = "server";
    form.field = ed.emptyEditor();
    return;
  }
  if (form.step === "server") {
    const def = parseServer(form.name, text);
    if (typeof def === "string") {
      form.problem = def;
      return;
    }
    form.server = text;
    form.field = ed.emptyEditor();
    if (text.startsWith("{")) save(state, form, def, effects);
    else form.step = "extra";
    return;
  }
  if (text) {
    const def = parseServer(form.name, form.server, [...form.extra, text]);
    if (typeof def === "string") form.problem = def;
    else form.extra.push(text);
    form.field = ed.emptyEditor();
    return;
  }
  const def = parseServer(form.name, form.server, form.extra);
  if (typeof def === "string") form.problem = def;
  else save(state, form, def, effects);
}

function save(state: State, form: McpForm, def: McpDef, effects: Effect[]) {
  state.panel!.mcp!.form = undefined;
  effects.push({ kind: "mcp", action: "add", server: form.name, def });
}

/** A paste goes into the field as one line, so a JSON object from a README fits. */
export function formPaste(form: McpForm, text: string) {
  form.field = ed.insert(form.field, text.replace(/\s*[\r\n]+\s*/g, " "));
}

/** The form's lines, and where the cursor is on the one being typed. */
export function formLines(form: McpForm, width: number, ellipsis: string): { line: Line; cursor?: number }[] {
  const label = (text: string) => ({ text: text.padEnd(LABEL), style: { fg: "textDim" } });
  const room = Math.max(8, width - LABEL - 2);
  const typing = (name: string) => {
    const view = fieldView(form.field, room, ellipsis);
    return { line: [label(name), ...view.spans], cursor: LABEL + view.cursor };
  };
  const done = (name: string, text: string) => ({ line: [label(name), { text, style: { fg: "text" } }] });
  const out: { line: Line; cursor?: number }[] = [];
  out.push(form.step === "name" ? typing("name") : done("name", form.name));
  if (form.step === "server") out.push(typing("server"));
  else if (form.step === "extra")
    out.push(done("server", form.server.length > room ? form.server.slice(0, room - 1) + ellipsis : form.server));
  if (form.step === "extra") {
    const kind = isUrl(form) ? "header" : "env";
    // Values may be secrets: once added only the name shows.
    for (const e of form.extra) out.push(done(kind, `${e.split(/[=:]/)[0]!.trim()}  set`));
    out.push(typing(kind));
  }
  let hint = "enter - next   escape - drop";
  if (form.step === "server") hint = "a command, an http(s):// URL or one server's JSON   enter - next";
  if (form.step === "extra") {
    const what = isUrl(form) ? "Name: value" : "KEY=value";
    hint = `${what}   enter - add   empty enter - save   escape - drop`;
  }
  out.push({ line: [{ text: form.problem ?? hint, style: { fg: form.problem ? "warn" : "textMute" } }] });
  return out;
}
