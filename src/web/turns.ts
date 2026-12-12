import { responseNamer } from "../client/accounts.ts";
import type { Landmark } from "../client/landmarks.ts";
import type { Item, Turn } from "../client/transcript.ts";
import type { FileChange, Profile } from "../protocol.ts";
import { h } from "./dom.ts";
import { markdown } from "./markdown.ts";

export type TurnContext = { unfolded: Set<string>; profiles: Profile[]; marks: Landmark[]; me?: string };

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

function question(item: Item & { kind: "question" }): HTMLElement {
  const settled = item.answer !== undefined;
  const label = item.answer === null ? "withdrawn" : item.choices.find((c) => c.id === item.answer)?.label ?? item.answer;
  return h(
    "div",
    { class: `question${settled ? " settled" : ""}` },
    h("p", { class: "q-title", text: item.title }),
    settled
      ? h("p", { class: "c-textMute", text: `answered: ${label}` })
      : h("div", { class: "choices" }, item.choices.map((c) => h("button", { class: `choice ${c.kind}`, "data-ask": item.ask, "data-choice": c.id, text: c.label }))),
  );
}

function itemEl(item: Item, ctx: TurnContext): HTMLElement {
  if (item.kind === "tool") return tool(item, ctx);
  if (item.kind === "question") return question(item);
  if (item.kind === "thinking") {
    const id = `t-${item.id}`;
    return h("details", { class: "thinking", "data-fold": id, open: ctx.unfolded.has(id) }, h("summary", { text: "thinking" }), ctx.unfolded.has(id) ? markdown(item.text) : []);
  }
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
  const by = turn.by.kind === "user" ? turn.by.name : turn.by.kind === "agent" ? "" : "core";
  const device = turn.by.kind === "user" ? turn.by.device?.name : undefined;
  const marks = ctx.marks.filter((m) => m.turn === turn.seq);
  const items: HTMLElement[] = [];
  turn.items.forEach((item, i) => {
    for (const m of marks.filter((m) => m.at === i)) items.push(mark(m, ctx.profiles));
    items.push(itemEl(item, ctx));
  });
  for (const m of marks.filter((m) => m.at >= turn.items.length)) items.push(mark(m, ctx.profiles));
  const account = responseNamer(ctx.profiles, "auto")?.(turn.profile);
  const end = turn.ended;
  const usage = end?.usage ? `${tokens(end.usage.input)} in  ${tokens(end.usage.output)} out` : "";
  return h(
    "section",
    { class: "turn" },
    h("div", { class: "prompt" }, by && h("span", { class: "pill", text: by }), device && h("span", { class: "c-textMute", text: ` from ${device}` }), h("div", { class: turn.by.kind === "agent" ? "c-textMute prompt-text" : "prompt-text", text: turn.prompt })),
    items,
    end
      ? h("div", { class: "end" }, end.reason !== "completed" && h("span", { class: end.reason === "cancelled" ? "c-warn" : "c-error", text: `${end.reason}${end.message ? `: ${end.message}` : ""}` }), usage && h("span", { text: usage }), account && h("span", { text: account }))
      : h("div", { class: "end working" }, h("span", { class: "spin" }), h("span", { text: turn.cancelRequested ? "cancelling" : "working" }), account && h("span", { text: account })),
  );
}

/** Marks before the first turn, such as a compaction of an imported conversation. */
export const leadingMarks = (ctx: TurnContext) => ctx.marks.filter((m) => m.turn === -1).map((m) => mark(m, ctx.profiles));
