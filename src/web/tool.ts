// A tool call as the terminal draws it: one line with a fold marker, its summary after the title,
// and when open the body the terminal's expanded view shows for that tool.
import type { Item } from "../client/transcript.ts";
import type { FileChange } from "../protocol.ts";
import { DEFAULTS } from "../tui/defaults.ts";
import { hunkFrom } from "../tui/diff.ts";
import { pendingSummary, summary } from "../tui/summaries.ts";
import { unnumbered } from "../tui/views/expanded.ts";
import { type Child, h } from "./dom.ts";
import { code, markdown } from "./markdown.ts";

type Tool = Item & { kind: "tool" };
type Input = Record<string, unknown>;
type Line = { kind: string; text: string; num?: number };

const { glyphs } = DEFAULTS.theme;

const str = (v: unknown) => (typeof v === "string" ? v : v === undefined || v === null ? "" : String(v));
const lang = (path: unknown) => /\.([A-Za-z0-9]+)$/.exec(str(path))?.[1]?.toLowerCase() ?? "";

/** Hunks with a gutter of line numbers and signs drawn by CSS, so a selection copies only the code. */
function diffEl(path: string, hunks: { oldStart?: number; newStart?: number; lines: Line[] }[]): HTMLElement {
  return h(
    "div",
    { class: "diff" },
    path && h("div", { class: "c-textMute", text: path }),
    hunks.map((hunk) => {
      let old = hunk.oldStart ?? 0;
      let now = hunk.newStart ?? 0;
      const numbered = hunk.oldStart !== undefined && hunk.newStart !== undefined;
      return h(
        "div",
        { class: "hunk" },
        hunk.lines.map((line) => {
          const num = line.kind === "-" ? old : now;
          if (line.kind !== "+") old++;
          if (line.kind !== "-") now++;
          let cls = "ctx";
          if (line.kind === "+") cls = "add";
          else if (line.kind === "-") cls = "del";
          return h("div", {
            class: `dl ${cls}`,
            "data-sign": line.kind === " " ? "" : line.kind,
            "data-num": numbered ? String(num) : "",
            text: line.text || " ",
          });
        }),
      );
    }),
  );
}

/** A change as the core recorded it. */
export function diff(change: FileChange): HTMLElement {
  return diffEl(
    `${change.path}  ${glyphs.plus}${change.added} ${glyphs.minus}${change.removed}`,
    (change.hunks ?? []).map((hk) => ({
      oldStart: hk.oldStart,
      newStart: hk.newStart,
      lines: hk.lines.map((l) => ({ kind: l[0] === "+" || l[0] === "-" ? l[0] : " ", text: l.slice(1) })),
    })),
  );
}

function fromStrings(before: string, after: string): { lines: Line[] } {
  return { lines: hunkFrom(before, after).lines };
}

const dim = (text: string) => text && h("div", { class: "c-textMute dim", text });
const out = (text: string, ok = true) =>
  text.trim() && h("pre", { class: `out${ok ? "" : " c-error"}`, text: text.replace(/\n+$/, "") });

/** What an open call shows, by tool. A tool not listed shows its input's fields and its result. */
function body(tool: Tool): Child[] {
  const input = (typeof tool.input === "object" && tool.input !== null ? tool.input : {}) as Input;
  const r = tool.result;
  const failed = r && !r.ok && out(r.text, false);
  switch (tool.name) {
    case "Write":
      if (r?.change) return [diff(r.change), failed];
      return [
        dim(str(input.file_path)),
        input.content !== undefined && code(str(input.content).split("\n"), lang(input.file_path)),
        r && out(r.text, r.ok),
      ];
    case "Edit":
      return [
        r?.change
          ? diff(r.change)
          : diffEl(str(input.file_path), [fromStrings(str(input.old_string), str(input.new_string))]),
        failed,
      ];
    case "MultiEdit": {
      const edits = Array.isArray(input.edits) ? (input.edits as Input[]) : [];
      if (r?.change) return [diff(r.change), failed];
      return [
        diffEl(
          str(input.file_path),
          edits.map((e) => fromStrings(str(e.old_string), str(e.new_string))),
        ),
        failed,
      ];
    }
    case "Bash":
      return [code(str(input.command).split("\n"), "sh"), r && out(r.text, r.ok)];
    case "Read":
      return [
        dim(str(input.file_path)),
        r?.ok ? code(unnumbered(r.text).replace(/\n$/, "").split("\n"), lang(input.file_path)) : failed,
      ];
    case "Grep":
    case "Glob":
      return [dim([str(input.pattern), str(input.path)].filter(Boolean).join("  ")), r && out(r.text, r.ok)];
    case "Agent":
    case "Task":
      return [markdown(str(input.prompt ?? input.description))];
    case "ExitPlanMode":
      return [markdown(str(input.plan))];
    default:
      return [h("pre", { class: "out fields", text: JSON.stringify(input, null, 2) }), r && out(r.text, r.ok)];
  }
}

/** The text after the title: a refusal, or the result's summary as the terminal words it. */
function tail(tool: Tool, choice: string | undefined): { text: string; cls: string } {
  const r = tool.result;
  if (r?.denied) return { text: ["denied", r.denied.reason].filter(Boolean).join(": "), cls: "c-warn" };
  if (choice === "reject") return { text: "rejected by you", cls: "c-warn" };
  if (r && !r.ok) return { text: r.text.trimStart().split("\n")[0] ?? "", cls: "c-error" };
  if (r) {
    const said = summary(tool.name, tool.input, r.text, glyphs, r.images, r.change).trim();
    const answered = choice === "allow_always" ? "always allowed" : "";
    return { text: [answered, said].filter(Boolean).join("  "), cls: "c-textMute" };
  }
  return { text: pendingSummary(tool.name, tool.input, glyphs), cls: "c-textMute" };
}

/** The call's line, and its body and nested items once opened. */
export function toolEl(tool: Tool, open: boolean, choice: string | undefined, children: Child[]): HTMLElement {
  const r = tool.result;
  let state = "failed";
  if (!r) state = "running";
  else if (r.denied || choice === "reject") state = "denied";
  else if (r.ok) state = "ok";
  const t = tail(tool, choice);
  const title = tool.title || tool.name;
  const call = h(
    "details",
    { class: `tool ${state}`, "data-fold": tool.call, open },
    h(
      "summary",
      {},
      !r && h("span", { class: "spin" }),
      h("span", { class: "tool-title", text: title }),
      t.text && h("span", { class: `tool-tail ${t.cls}`, text: t.text }),
    ),
    open ? [h("div", { class: "tool-body" }, body(tool)), children] : [],
  );
  // Pictures show under the line whether it is open or not, as in the terminal.
  if (!r?.images?.length) return call;
  return h(
    "div",
    { class: "tool-wrap" },
    call,
    h(
      "div",
      { class: "prompt-pictures" },
      r.images.map((i) =>
        h(
          "button",
          {
            class: "picture",
            "data-picture": i.path,
            "aria-label": `image ${i.width ?? ""}x${i.height ?? ""} ${i.path}`,
          },
          h("img", { alt: "" }),
        ),
      ),
    ),
  );
}
