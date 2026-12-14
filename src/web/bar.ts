// The row under the prompt, as the terminal's status line: the same segments in the same order.
// A segment the terminal can change opens its picker here.
import { profileLabel } from "../client/accounts.ts";
import { changedFiles } from "../client/changes.ts";
import { shortPath } from "../client/places.ts";
import { runningSubagents } from "../client/transcript.ts";
import { isAway, whereRuns } from "../client/workers.ts";
import type { LimitWindow } from "../protocol.ts";
import { DEFAULTS } from "../tui/defaults.ts";
import { meter, modelRole, readableModel, resetTime, tokens, windowLabel } from "../tui/views/parts.ts";
import { ownCore } from "./cores.ts";
import { type Child, h } from "./dom.ts";
import { spans } from "./markdown.ts";
import { agentOf, subagentsOf } from "./sheets.ts";
import { connText, type WebState } from "./state.ts";
import { noticeEls, pickedFolder } from "./where.ts";
import { placesOn } from "./where-to.ts";

const { layout } = DEFAULTS;
const { glyphs } = DEFAULTS.theme;

export function barEls(state: WebState): Child[] {
  const segs = [
    model(state),
    account(state),
    mode(state),
    now(state),
    subagents(state),
    worker(state),
    changes(state),
    folder(state),
    context(state),
    ...limits(state),
    connection(state),
    // The notice comes last and goes when its time is up, as in the terminal's status line.
    ...noticeEls(state),
  ].filter(Boolean);
  return segs;
}

/** What the bar shows, to redraw it only when that changes. */
export function barKey(state: WebState): string {
  const a = agentOf(state);
  const view = state.open ? state.views.get(state.open) : undefined;
  return JSON.stringify([
    a && [a.model, a.resolved, a.effort, a.mode, a.profile, a.context, a.state, a.backend],
    state.profiles.map((p) => [p.id, p.label]),
    state.limits,
    state.conn,
    state.core,
    state.open,
    view?.lastSeq,
    state.sessions.map((s) => [s.id, s.changed, s.agents.map((x) => x.waiting)]),
    state.workers,
    state.where,
    state.notice ?? null,
    Math.floor(state.now / 60_000),
  ]);
}

function pill(text: string, role: string, attrs: Record<string, string>): HTMLElement {
  return h("button", { class: `seg pill bg-${role}`, ...attrs, text });
}

function model(state: WebState): Child {
  const a = agentOf(state);
  if (!a?.model) return undefined;
  const listed = state.options?.models.find((m) => m.id === a.model)?.name;
  let name = listed ?? a.modelName ?? readableModel(a.model);
  if (a.model === "default" && a.resolved) name = readableModel(a.resolved);
  return pill([name, a.effort].filter(Boolean).join(" "), modelRole(a.resolved ?? a.model), {
    "data-sheet": "model",
    "aria-label": "model",
  });
}

/** A guest sees the account, and picks it only when the owner gave it more than one. */
function account(state: WebState): Child {
  if (state.profiles.length <= 1) return undefined;
  const a = agentOf(state);
  return pill(profileLabel(state.profiles, a?.profile ?? "default"), "accent2", {
    "data-sheet": "account",
    "aria-label": "account",
  });
}

function mode(state: WebState): Child {
  const a = agentOf(state);
  if (!a?.mode) return undefined;
  const listed = [...(state.options?.modes ?? []), ...Object.values(state.welcome?.modes ?? {}).flat()];
  const name = listed.find((m) => m.id === a.mode)?.name ?? a.mode;
  if (a.mode === "default")
    return h("button", { class: "seg c-textMute", "data-sheet": "mode", "aria-label": "mode", text: name });
  return pill(name, layout.modeRoles[a.mode] ?? "warn", { "data-sheet": "mode", "aria-label": "mode" });
}

function now(state: WebState): Child {
  const view = state.open ? state.views.get(state.open) : undefined;
  const a = agentOf(state);
  const turns = view?.transcript.turns ?? [];
  const asking = turns.some((t) =>
    t.items.some(function open(i): boolean {
      if (i.kind === "question") return i.answer === undefined;
      if (i.kind === "tool") return i.children.some(open);
      if (i.kind === "subagent") return i.items.some(open);
      return false;
    }),
  );
  const others = state.sessions.filter((s) => s.id !== state.open && s.agents.some((x) => x.waiting)).length;
  const parts: Child[] = [];
  if (asking) parts.push(h("span", { class: "c-warn b", text: `${glyphs.waiting} waiting for you` }));
  else if (a?.state === "working")
    parts.push(h("span", { class: "c-accent" }, h("span", { class: "spin" }), " working"));
  else if (a?.state === "failed") parts.push(h("span", { class: "c-error", text: "failed" }));
  else if (a?.state === "needs_login") parts.push(h("span", { class: "c-warn", text: "needs login" }));
  else if (a?.state === "starting")
    parts.push(h("span", { class: "c-textDim" }, h("span", { class: "spin" }), " starting"));
  if (others)
    parts.push(
      h("button", {
        class: "seg c-warn b",
        "data-drawer": "1",
        text: `${glyphs.waiting} ${others} other${others > 1 ? "s" : ""} waiting`,
      }),
    );
  return parts.length ? h("span", { class: "seg" }, parts) : undefined;
}

function subagents(state: WebState): Child {
  const view = state.open ? state.views.get(state.open) : undefined;
  if (!view) return undefined;
  const running = runningSubagents(view.transcript.turns.flatMap((t) => t.items)).length;
  const all = subagentsOf(state).length;
  if (!running && !all) return undefined;
  const n = running || all;
  const text = ` ${n} subagent${n === 1 ? "" : "s"}`;
  return h(
    "button",
    { class: `seg ${running ? "c-accent" : "c-textMute"}`, "data-sheet": "subagents" },
    running ? h("span", { class: "spin" }) : false,
    running ? text : text.trim(),
  );
}

function worker(state: WebState): Child {
  const t = state.open === undefined ? undefined : state.views.get(state.open)?.transcript;
  const name = t?.worker?.name ?? state.sessions.find((s) => s.id === state.open)?.worker;
  if (!t || !name) return undefined;
  const listed = state.workers?.find((w) => w.name === name);
  if (listed && !t.worker) t.worker = { name, os: listed.os };
  const on = t.worker ?? { name, os: "" };
  const away = isAway(state.workers, on.name);
  if (ownCore(state)) return away ? h("span", { class: "seg c-warn", text: "folder not shared now" }) : undefined;
  return h("span", {
    class: `seg ${away ? "c-warn" : "c-textDim"}`,
    "data-worker": on.name,
    text: `on ${whereRuns(on.name, on.os || undefined)}${away ? ", away" : ""}`,
  });
}

function changes(state: WebState): Child {
  const info = state.sessions.find((s) => s.id === state.open);
  const view = state.open ? state.views.get(state.open) : undefined;
  let sum: { added: number; removed: number } | undefined = info?.changed;
  if (!sum && view)
    sum = changedFiles(view.transcript.turns).reduce(
      (s, f) => ({ added: s.added + f.added, removed: s.removed + f.removed }),
      { added: 0, removed: 0 },
    );
  if (!sum || (!sum.added && !sum.removed)) return undefined;
  return h(
    "button",
    { class: "seg", "data-sheet": "changes", "aria-label": "changed files" },
    h("span", { class: "c-diffAdded", text: `${glyphs.plus}${sum.added}` }),
    h("span", { class: "c-diffRemoved", text: ` ${glyphs.minus}${sum.removed}` }),
  );
}

/** The open session's folder, or where the next one starts. */
function folder(state: WebState): Child {
  const t = state.open ? state.views.get(state.open)?.transcript : undefined;
  const info = state.sessions.find((s) => s.id === state.open);
  const workerName = t?.worker?.name ?? info?.worker;
  const cwd = t?.cwd || info?.cwd || (state.open ? "" : pickedFolder(state).cwd);
  if (!cwd) return undefined;
  const on = state.core ? placesOn(state, state.core).find((c) => (c.worker ?? "") === (workerName ?? "")) : undefined;
  return h("button", {
    class: "seg c-accent2",
    "data-drawer": "1",
    text: shortPath(cwd, on?.home ?? state.welcome?.home),
  });
}

function context(state: WebState): Child {
  const c = agentOf(state)?.context;
  if (!c || c.windowTokens <= 0) return undefined;
  const bar = meter(
    1 - c.usedTokens / c.windowTokens,
    glyphs,
    layout.meterUsedFirst,
    10,
    c.compactAt && c.compactAt / c.windowTokens,
  );
  return h(
    "span",
    { class: "seg", title: "context" },
    h("span", { class: "c-textMute", text: "ctx " }),
    spans(bar.spans),
    h("span", { class: `c-${bar.role}`, text: ` ${tokens(c.usedTokens)}/${tokens(c.windowTokens)}` }),
  );
}

/** The open agent's account's windows, or the default account's with no session open. */
export function windowsOf(state: WebState): LimitWindow[] {
  return state.limits[agentOf(state)?.profile ?? "default"]?.windows ?? [];
}

function limits(state: WebState): Child[] {
  const shown = windowsOf(state)
    .filter((w) => layout.limits.includes(w.name))
    .sort((a, b) => layout.limits.indexOf(a.name) - layout.limits.indexOf(b.name));
  return shown.map((w) => {
    const left = Math.max(0, Math.min(100, Math.round(100 - w.usedPercent)));
    const bar = meter(left / 100, glyphs, layout.meterUsedFirst);
    return h(
      "button",
      { class: "seg limit", "data-go": "usage", "aria-label": `usage ${windowLabel(w.name, layout.limitLabels)}` },
      h("span", { class: "c-textMute", text: `${windowLabel(w.name, layout.limitLabels)} ` }),
      spans(bar.spans),
      h("span", { class: `c-${bar.role}`, text: ` ${left}%` }),
      w.resetsAt ? h("span", { class: "c-textMute", text: ` ${resetTime(w.resetsAt, state.now)}` }) : false,
    );
  });
}

/** Always there, quiet when healthy: a test and a person both read "on <computer>" from it. */
function connection(state: WebState): Child {
  const c = state.conn.state;
  let cls = "c-textMute";
  if (c === "lost") cls = "c-error b";
  else if (c === "refused" || c === "removed") cls = "c-error b";
  return h("span", { class: `seg conn ${c} ${cls}`, role: "status", text: connText(state) });
}
