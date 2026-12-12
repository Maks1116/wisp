import { profileLabel } from "../client/accounts.ts";
import type { AgentView } from "../client/transcript.ts";
import { h, type Child } from "./dom.ts";
import { leadingMarks, turnEl, type TurnContext } from "./turns.ts";
import type { AgentOptions, Sheet, SessionView, WebState } from "./state.ts";

/** The session's first agent, as its log says, else as its listing says. */
export function agentOf(state: WebState): (Partial<AgentView> & { backend: string }) | undefined {
  const view = state.open ? state.views.get(state.open) : undefined;
  const logged = view && Object.values(view.transcript.agents)[0];
  if (logged) return logged;
  return state.sessions.find((s) => s.id === state.open)?.agents[0];
}

/** Model, mode and account, each a button that opens its list. */
export function chips(state: WebState): Child[] {
  const a = agentOf(state);
  if (!a) return [];
  const mode = a.mode && (state.welcome?.modes[a.backend]?.find((m) => m.id === a.mode)?.name ?? a.mode);
  return [
    h("button", { class: "chip", "data-sheet": "model", text: [a.modelName ?? a.model ?? "model", a.effort].filter(Boolean).join(" ") }),
    h("button", { class: "chip", "data-sheet": "mode", text: mode ?? "mode" }),
    h("button", { class: "chip", "data-sheet": "account", text: profileLabel(state.profiles, a.profile ?? "default") }),
  ];
}

/** The list a chip opens, from what the core offers for this session. Accounts by label only. */
export function sheetFor(kind: Sheet["kind"], options: AgentOptions, state: WebState, model?: string): Sheet {
  const a = agentOf(state);
  if (kind === "model")
    return { title: "Model", kind, options: options.models.filter((m) => !m.program).map((m) => ({ id: m.id, label: m.name, detail: [m.description, m.note].filter(Boolean).join("  "), current: m.id === a?.model })) };
  if (kind === "effort") {
    const m = options.models.find((o) => o.id === model);
    return { title: `Effort for ${m?.name ?? model}`, kind, model, options: (m?.efforts ?? []).map((e) => ({ id: e, label: e, current: e === a?.effort })) };
  }
  if (kind === "mode") return { title: "Mode", kind, options: options.modes.map((m) => ({ id: m.id, label: m.name, detail: m.description, current: m.id === a?.mode })) };
  return {
    title: "Account",
    kind,
    options: options.profiles.map((p) => ({ id: p.id, label: profileLabel(options.profiles, p.id), detail: p.available ? "" : p.reason, disabled: !p.available, current: p.id === a?.profile })),
  };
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
