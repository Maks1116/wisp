import { plainLine } from "../client/plain.ts";
import { responseNamer } from "../client/accounts.ts";
import type { Landmark } from "../client/landmarks.ts";
import { inner, type Item, type Subagent, type Turn } from "../client/transcript.ts";
import type { FileChange, Profile } from "../protocol.ts";
import { pictureEls } from "./pictures.ts";
import { h } from "./dom.ts";
import { markdown } from "./markdown.ts";

export type TurnContext = { unfolded: Set<string>; profiles: Profile[]; marks: Landmark[]; me?: string; names?: Map<string, string> };

const tokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n));

/** A diff wraps instead of scrolling sideways: each line keeps its sign in a gutter. */
export function diff(change: FileChange): HTMLElement {
  return h(
    "div",
    { class: "diff" },
    h("div", { class: "diff-head" }, h("span", { text: change.path }), h("span", { class: "c-diffAdded", text: ` +${change.added}` }), h("span", { class: "c-diffRemoved", text: ` -${change.removed}` })),
    (change.hunks ?? []).map((hunk) =>
      h(
        "div",
        { class: "hunk" },
        hunk.lines.map((line) => h("div", { class: `dl ${line[0] === "+" ? "add" : line[0] === "-" ? "del" : "ctx"}`, "data-sign": line[0] === " " ? "" : line[0] }, line.slice(1) || " ")),
      ),
    ),
  );
}

function tool(item: Item & { kind: "tool" }, ctx: TurnContext): HTMLElement {
  const r = item.result;
  const state = !r ? "running" : r.denied ? "denied" : r.ok ? "ok" : "failed";
  const body = () => [
    r?.change ? diff(r.change) : h("pre", { class: "out", text: JSON.stringify(item.input, null, 2) }),
    r?.denied && h("p", { class: "c-warn", text: `refused without asking${r.denied.reason ? `: ${r.denied.reason}` : ""}` }),
    r && !r.change && r.text && h("pre", { class: "out", text: r.text }),
    item.children.map((c) => itemEl(c, ctx)),
  ];
  return h(
    "details",
    { class: `tool ${state}`, "data-fold": item.call, open: ctx.unfolded.has(item.call) },
    h("summary", {}, h("span", { class: "tool-name", text: item.name }), h("span", { class: "tool-title", text: item.title === item.name ? "" : item.title }), h("span", { class: `tool-state ${state}`, text: state === "ok" ? "" : state })),
    ctx.unfolded.has(item.call) ? body() : [],
  );
}

/** A card per subagent: its description, kind and state, then what it does or reported, and open its own transcript. */
function subagent(sub: Subagent, ctx: TurnContext, ended: boolean): HTMLElement {
  const id = `sub-${sub.id}`;
  const e = sub.ended;
  const state = !e ? (ended ? "working in the background" : "working") : e.outcome === "completed" ? "done" : `${e.outcome}${e.message ? `: ${e.message}` : ""}`;
  const cls = !e ? "running" : e.outcome === "completed" ? "ok" : e.outcome === "failed" ? "failed" : "denied";
  const u = e?.usage;
  const spent = [e?.model, u && `${tokens(u.tokens)} tokens`, u && `${u.toolUses} tool calls`, u && `${Math.round(u.durationMs / 1000)}s`].filter(Boolean).join("   ");
  const last = [...sub.items].reverse().find((i) => i.kind !== "question");
  const now = !e && last ? (last.kind === "tool" ? last.title : last.kind === "subagent" ? last.description : last.kind === "message" ? last.text.trim().split("\n").at(-1) : "thinking") : "";
  const open = ctx.unfolded.has(id);
  return h(
    "details",
    { class: `subagent ${cls}`, "data-fold": id, open },
    h("summary", {},
      h("span", { class: "sub-head" }, !e && h("span", { class: "spin" }), h("span", { class: "sub-name", text: sub.description || "a subagent" }), sub.type && h("span", { class: "c-textMute", text: ` ${sub.type}` })),
      h("span", { class: `tool-state ${cls}`, text: state }),
      spent && h("span", { class: "sub-line c-textMute", text: spent }),
      !open && (e?.summary || now) && h("span", { class: "sub-line c-textDim", text: e?.summary ? plainLine(e.summary) : now }),
    ),
    open && sub.prompt ? h("div", { class: "sub-prompt" }, h("span", { class: "c-textMute", text: "asked to" }), h("div", { class: "sub-prompt-text c-textDim", text: sub.prompt })) : [],
    open ? sub.items.map((c) => itemEl(c, ctx, ended)) : [],
  );
}

function question(item: Item & { kind: "question" }, ctx: TurnContext): HTMLElement {
  const settled = item.answer !== undefined;
  const label = item.answer === null ? "withdrawn" : item.choices.find((c) => c.id === item.answer)?.label ?? item.answer;
  return h(
    "div",
    { class: `question${settled ? " settled" : ""}` },
    h("p", { class: "q-title", text: item.title }),
    item.subagent !== undefined && h("p", { class: "c-textDim", text: `asked by the subagent ${ctx.names?.get(item.subagent) || "without a name"}` }),
    settled
      ? h("p", { class: "c-textMute", text: `answered: ${label}` })
      : h("div", { class: "choices" }, item.choices.map((c) => h("button", { class: `choice ${c.kind}`, "data-ask": item.ask, "data-choice": c.id, text: c.label }))),
  );
}

function itemEl(item: Item, ctx: TurnContext, ended = false): HTMLElement {
  if (item.kind === "subagent") return subagent(item, ctx, ended);
  if (item.kind === "tool" && item.children.some((c) => c.kind === "subagent")) return h("div", { class: "subagents" }, item.children.map((c) => itemEl(c, ctx, ended)));
  if (item.kind === "tool") return tool(item, ctx);
  if (item.kind === "question") return question(item, ctx);
  if (item.kind === "thinking") {
    const id = `t-${item.id}`;
    return h("details", { class: "thinking", "data-fold": id, open: ctx.unfolded.has(id) }, h("summary", { text: "thinking" }), ctx.unfolded.has(id) ? markdown(item.text) : []);
  }
  if (item.plain) return h("div", { class: "message plain", text: item.text });
  return h("div", { class: "message" }, markdown(item.text));
}

function mark(m: Landmark, profiles: Profile[]): HTMLElement {
  const label = (id: string) => responseNamer(profiles, "always")!(id) ?? id;
  const text =
    m.kind === "compacted"
      ? `compacted ${m.auto ? "automatically" : "on request"}  ${m.tokensAfter ? `${tokens(m.tokensBefore)} to ${tokens(m.tokensAfter)}` : `from ${tokens(m.tokensBefore)}`}`
      : m.kind === "profile"
        ? `profile ${label(m.profile)}   ${m.reason}`
        : `context not carried over   ${m.reason}`;
  return h("div", { class: `mark${m.kind === "fresh" ? " c-warn" : ""}`, text });
}

/** One turn: who asked and from where, what came back with its marks in place, and how it ended. */
export function turnEl(turn: Turn, ctx: TurnContext): HTMLElement {
  const by = turn.by.kind === "user" ? turn.by.name : turn.by.kind === "agent" ? "" : "wisp";
  const device = turn.by.kind === "user" ? turn.by.device?.name : undefined;
  const marks = ctx.marks.filter((m) => m.turn === turn.seq);
  const items: HTMLElement[] = [];
  const names = new Map<string, string>();
  const name = (list: Item[]): void => list.forEach((i) => (i.kind === "subagent" && names.set(i.id, i.description), name(inner(i))));
  name(turn.items);
  const here = { ...ctx, names };
  turn.items.forEach((item, i) => {
    for (const m of marks.filter((m) => m.at === i)) items.push(mark(m, ctx.profiles));
    items.push(itemEl(item, here, !!turn.ended));
  });
  for (const m of marks.filter((m) => m.at >= turn.items.length)) items.push(mark(m, ctx.profiles));
  const account = responseNamer(ctx.profiles, "auto")?.(turn.profile);
  const end = turn.ended;
  const usage = end?.usage ? `${tokens(end.usage.input)} in  ${tokens(end.usage.output)} out` : "";
  return h(
    "section",
    { class: "turn" },
    h("div", { class: "prompt" }, by && h("span", { class: "pill", text: by }), device && h("span", { class: "c-textMute", text: ` from ${device}` }), h("div", { class: turn.by.kind === "agent" ? "c-textMute prompt-text" : "prompt-text", text: turn.prompt })),
    pictureEls(turn),
    items,
    end
      ? h("div", { class: "end" }, end.reason !== "completed" && h("span", { class: end.reason === "cancelled" ? "c-warn" : "c-error", text: `${end.reason}${end.message ? `: ${end.message}` : ""}` }), usage && h("span", { text: usage }), account && h("span", { text: account }))
      : h("div", { class: "end working" }, h("span", { class: "spin" }), h("span", { text: turn.cancelRequested ? "cancelling" : "working" }), account && h("span", { text: account })),
  );
}

/** Marks before the first turn, such as a compaction of an imported conversation. */
export const leadingMarks = (ctx: TurnContext) => ctx.marks.filter((m) => m.turn === -1).map((m) => mark(m, ctx.profiles));
