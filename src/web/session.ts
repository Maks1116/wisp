import { isAway, whereRuns } from "../client/workers.ts";
import { profileLabel } from "../client/accounts.ts";
import type { AgentView } from "../client/transcript.ts";
import { h, type Child } from "./dom.ts";
import { agentOf, sheetFor, subagentsOf } from "./sheets.ts";
export { agentOf, sheetFor };
import { leadingMarks, turnEl, type TurnContext } from "./turns.ts";
import type { AgentOptions, Sheet, SessionView, WebState } from "./state.ts";

/** Model, mode and account, each a button that opens its list. */
export function chips(state: WebState): Child[] {
  const a = agentOf(state);
  if (!a) return [];
  const mode = a.mode && (state.welcome?.modes[a.backend]?.find((m) => m.id === a.mode)?.name ?? a.mode);
  return [
    h("button", { class: "chip", "data-sheet": "model", text: [a.modelName ?? a.model ?? "model", a.effort].filter(Boolean).join(" ") }),
    h("button", { class: "chip", "data-sheet": "mode", text: mode ?? "mode" }),
    // The accounts are the owner's: a device that lends a folder sees which, and cannot pick.
    h(state.welcome?.reach === "own" ? "span" : "button", { class: "chip", ...(state.welcome?.reach === "own" ? {} : { "data-sheet": "account" }), text: profileLabel(state.profiles, a.profile ?? "default") }),
    subagentChip(state),
    workerChip(state),
  ];
}

/** Where the session runs, when on a worker: its name and OS, and away when the core no longer lists it. */
function workerChip(state: WebState): Child {
  const t = state.open === undefined ? undefined : state.views.get(state.open)?.transcript;
  const name = t?.worker?.name ?? state.sessions.find((s) => s.id === state.open)?.worker;
  if (!t || !name) return undefined;
  const listed = state.workers?.find((w) => w.name === name);
  if (listed && !t.worker) t.worker = { name, os: listed.os };
  const on = t.worker ?? { name, os: "" };
  const away = isAway(state.workers, on.name);
  if (state.welcome?.reach === "own") return away ? h("span", { class: "chip quiet c-warn", text: "folder not shared now" }) : undefined;
  return h("span", { class: `chip quiet${away ? " c-warn" : ""}`, "data-worker": on.name, text: `on ${whereRuns(on.name, on.os || undefined)}${away ? ", away" : ""}` });
}

/** How many subagents there are, the running ones said first: a tap lists them. */
function subagentChip(state: WebState): Child {
  const all = subagentsOf(state);
  if (!all.length) return undefined;
  const running = all.filter((r) => !r.sub.ended).length;
  const text = running ? `${running} subagent${running === 1 ? "" : "s"} working` : `${all.length} subagent${all.length === 1 ? "" : "s"}`;
  return h("button", { class: `chip${running ? " working" : ""}`, "data-sheet": "subagents", text });
}

export function sheetEl(sheet: Sheet): HTMLElement {
  return h(
    "div",
    { class: "sheet", role: "dialog", "aria-label": sheet.title },
    h("div", { class: "sheet-head" }, h("span", { text: sheet.title }), h("button", { class: "quiet", "data-close": "1", text: "close" })),
    h(
      "ul",
      { class: "rows" },
      sheet.options.map((o) =>
        h("li", {}, h("button", { class: `row-main${o.current ? " current" : ""}`, "data-pick": o.id, disabled: o.disabled }, h("span", { class: "row-title", text: o.label }), o.detail && h("span", { class: "row-sub", text: o.detail }))),
      ),
    ),
  );
}

type Cached = { el: HTMLElement; sig: string; seq: number };
const caches = new WeakMap<Element, Map<number, Cached>>();

/**
 * Draws the turns into `box`, rebuilding only those that changed: a finished turn is looked at
 * again only after a new event, a running one on every delta.
 */
export function drawTurns(box: HTMLElement, view: SessionView, ctx: TurnContext) {
  let cache = caches.get(box);
  if (!cache) caches.set(box, (cache = new Map()));
  const folds = [...ctx.unfolded].join(",");
  const lead = leadingMarks(ctx);
  const wanted: HTMLElement[] = [...lead];
  for (const turn of view.transcript.turns) {
    const had = cache.get(turn.seq);
    const marks = ctx.marks.filter((m) => m.turn === turn.seq).length;
    if (had && turn.ended && had.seq === view.lastSeq && had.sig.startsWith(`${folds}|${marks}|`)) {
      wanted.push(had.el);
      continue;
    }
    const sig = `${folds}|${marks}|${JSON.stringify(turn)}`;
    const el = had && had.sig === sig ? had.el : turnEl(turn, ctx);
    cache.set(turn.seq, { el, sig, seq: view.lastSeq });
    wanted.push(el);
  }
  const same = wanted.length === box.children.length && wanted.every((el, i) => box.children[i] === el);
  if (!same) box.replaceChildren(...wanted);
}

/** Prompts waiting behind the running turn, each with a way to take it back. */
export function queueEls(state: WebState): Child[] {
  const a = agentOf(state);
  const queue = (a && "queue" in a ? a.queue : undefined) ?? [];
  return queue.map((q) => h("div", { class: "queued" }, h("span", { class: "queued-text", text: q.text }), h("button", { class: "quiet", "data-unqueue": q.queued, text: "remove" })));
}
