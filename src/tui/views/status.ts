import { isOwn } from "../reach.ts";
import type { AgentView } from "../../client/transcript.ts";
import { runningSubagents } from "../../client/transcript.ts";
import { overviewRows } from "../overview.ts";
import { sessionWorker } from "../workers.ts";
import type { LimitWindow } from "../../protocol.ts";
import type { Segment } from "../defaults.ts";
import type { Line, Span } from "../grid.ts";
import { markOf, modesOf, openAgent, openQuestion, openView, running, type State } from "../state.ts";
import { changeTotals } from "../changes.ts";
import { profileLabel } from "../accounts.ts";
import { cost, folderName, home, joined, meter, modelRole, pill, resetTime, spinner, tokens, windowLabel } from "./parts.ts";

/**
 * The row under the prompt box: the segments `[layout].status` names, in its order. When they do
 * not fit, whole groups go, least important segment first by `[layout].statusPriority`. The
 * folder's turn comes twice: first it shortens to its name, then it goes.
 */
export function statusLine(state: State, width: number): Line {
  return statusLayout(state, width).line;
}

/** The status line and the columns each segment ended up in, for clicks on it. */
export function statusLayout(state: State, width: number): { line: Line; at: { segment: Segment; from: number; to: number }[] } {
  const parts = state.settings.layout.status.map((segment) => ({ segment, groups: focused(state, segment, segmentGroups(state, segment)) }));
  const priority = state.settings.layout.statusPriority;
  const rank = (s: Segment) => (priority.includes(s) ? priority.indexOf(s) : priority.length);
  const size = () => Bun.stringWidth(joined(parts.flatMap((p) => p.groups)).map((s) => s.text).join(""));
  let short = false;
  while (size() > width) {
    const victim = parts.filter((p) => p.groups.length).sort((a, b) => rank(b.segment) - rank(a.segment))[0];
    if (!victim) break;
    if (victim.segment === "folder" && !short) {
      short = true;
      victim.groups = [[{ text: folderName(openView(state)?.transcript.cwd || state.newCwd, state.home), style: { fg: "accent2" } }]];
    } else victim.groups.pop();
  }
  const at: { segment: Segment; from: number; to: number }[] = [];
  let x = 0;
  for (const p of parts) {
    const groups = p.groups.filter((g) => g.length);
    if (!groups.length) continue;
    if (x) x += 3;
    const w = Bun.stringWidth(joined(groups).map((s) => s.text).join(""));
    at.push({ segment: p.segment, from: x, to: x + w });
    x += w;
  }
  return { line: joined(parts.flatMap((p) => p.groups)), at };
}

/** The pill with the bar's focus, drawn in `focus` with an underline, so it follows the theme. */
function focused(state: State, segment: Segment, groups: Span[][]): Span[][] {
  if (state.barFocus !== segment) return groups;
  const { pillLeft, pillRight } = state.settings.glyphs;
  const edge = (s: Span) => !s.style?.bg && (s.text === pillLeft || s.text === pillRight) && s.text !== "";
  return groups.map((g) => g.map((s) => (edge(s) ? { ...s, style: { ...s.style, fg: "focus" } } : { ...s, style: { ...s.style, fg: "onAccent", bg: "focus", bold: true, underline: true } })));
}

function segmentGroups(state: State, segment: Segment): Span[][] {
  const { glyphs } = state.settings;
  const view = openView(state);
  const agents = view ? Object.values(view.transcript.agents) : [];
  const agent = openAgent(state);
  switch (segment) {
    case "model":
      if (!agent?.model) return [];
      return [pill([modelLabel(state, agent), agent.effort].filter(Boolean).join(" "), modelRole(agent.resolved ?? agent.model), glyphs)];
    case "profile":
      return state.profiles.length > 1 ? [pill(profileLabel(state.profiles, agent?.profile ?? "default"), "accent2", glyphs)] : [];
    case "account": {
      const id = agent?.profile ?? "default";
      const account = state.profiles.find((p) => p.id === id)?.account;
      if (!account) return state.profiles.length ? [[{ text: "not signed in", style: { fg: "warn" } }]] : [];
      return [pill([profileLabel(state.profiles, id), account.plan].filter(Boolean).join(" "), "info", glyphs)];
    }
    case "mode": {
      const mode = agent?.mode;
      if (!mode || mode === "default") return [];
      const name = modesOf(state).find((m) => m.id === mode)?.name ?? mode;
      return [pill(name, state.settings.layout.modeRoles[mode] ?? "warn", glyphs)];
    }
    case "changes": {
      const totals = changeTotals(state);
      if (!totals) return [];
      return [[{ text: `${glyphs.plus}${totals.added}`, style: { fg: "diffAdded" } }, { text: ` ${glyphs.minus}${totals.removed}`, style: { fg: "diffRemoved" } }]];
    }
    case "subagents": {
      const n = view ? runningSubagents(view.transcript.turns.flatMap((t) => t.items)).length : 0;
      if (n) return [[{ text: `${spinner(glyphs, state.now)} ${n} subagent${n === 1 ? "" : "s"}`, style: { fg: "accent" } }]];
      const listed = overviewRows(view).length;
      return listed ? [[{ text: `${listed} subagent${listed === 1 ? "" : "s"}`, style: { fg: "textMute" } }]] : [];
    }
    case "worker": {
      const where = state.open === undefined ? (state.newWorker ? sessionWorker(state, undefined, state.newWorker) : undefined) : sessionWorker(state, view, view?.transcript.worker?.name ?? state.sessions.find((s) => s.id === state.open)?.worker);
      if (!where) return [];
      // A device that only lends a folder runs every session on itself: its folder says enough.
      if (isOwn(state)) return where.away ? [[{ text: "folder not shared now", style: { fg: "warn" } }]] : [];
      return [[{ text: `on ${where.text}`, style: { fg: "textDim" } }, ...(where.away ? [{ text: "  away", style: { fg: "warn" } }] : [])]];
    }
    case "state": {
      const groups: Span[][] = [];
      if (openQuestion(view)) groups.push([{ text: `${glyphs.waiting} waiting for you`, style: { fg: "warn", bold: true } }]);
      else if (running(view)) groups.push([{ text: `${spinner(glyphs, state.now)} working`, style: { fg: "accent" } }]);
      else if (agent?.state === "failed") groups.push([{ text: "failed", style: { fg: "error" } }]);
      else if (agent?.state === "needs_login") groups.push([{ text: "needs login", style: { fg: "warn" } }]);
      else if (agent?.state === "starting") groups.push([{ text: `${spinner(glyphs, state.now)} starting`, style: { fg: "textDim" } }]);
      const others = state.sessions.filter((info) => info.id !== state.open && markOf(state, info) === "waiting").length;
      if (others) groups.push([{ text: `${glyphs.waiting} ${others} other${others > 1 ? "s" : ""} waiting`, style: { fg: "warn", bold: true } }]);
      return groups;
    }
    case "folder":
      return [[{ text: home(view?.transcript.cwd || state.newCwd, state.home), style: { fg: "accent2" } }]];
    case "title":
      return view?.transcript.title ? [[{ text: view.transcript.title, style: { fg: "textDim" } }]] : [];
    case "context": {
      const c = agent?.context;
      if (!c || c.windowTokens <= 0) return [];
      const bar = meter(1 - c.usedTokens / c.windowTokens, glyphs, state.settings.layout.meterUsedFirst, 10, c.compactAt && c.compactAt / c.windowTokens);
      return [[{ text: "ctx ", style: { fg: "textMute" } }, ...bar.spans, { text: ` ${tokens(c.usedTokens)}/${tokens(c.windowTokens)}`, style: { fg: bar.role } }]];
    }
    case "limits":
      return limitGroups(state, limitWindows(state, agent));
    case "cost": {
      const usd = agents.reduce((sum, a) => sum + (a.usage.costUsd ?? 0), 0);
      return usd ? [[{ text: cost(usd), style: { fg: "textDim" } }]] : [];
    }
    case "tokens": {
      const n = agents.reduce((sum, a) => sum + a.usage.input + a.usage.output + a.usage.cacheRead + a.usage.cacheWrite, 0);
      return n ? [[{ text: `${tokens(n)} tokens`, style: { fg: "textMute" } }]] : [];
    }
    case "connection": {
      const core = state.core ?? "the computer that runs Claude";
      if (state.connection.state === "lost") {
        const wait = Math.max(0, Math.ceil(((state.connection.retryAt ?? state.now) - state.now) / 1000));
        const why = state.connection.reason ? `: ${state.connection.reason}` : "";
        return [[{ text: `${core} lost${why}, retrying${wait ? ` in ${wait}s` : ""}`, style: { fg: "error", bold: true } }]];
      }
      if (state.connection.state === "refused") return [[{ text: `${core} refused this device`, style: { fg: "error", bold: true } }]];
      if (state.connection.state === "removed") return [[{ text: `${core} removed this device`, style: { fg: "error", bold: true } }]];
      if (state.connection.state === "waiting") return [[{ text: `${core} waits to approve this device`, style: { fg: "warn" } }]];
      if (state.connection.state === "connecting") return [[{ text: state.core ? `connecting to ${core}` : "connecting", style: { fg: "textMute" } }]];
      return state.core ? [[{ text: `on ${core}`, style: { fg: "textMute" } }]] : [];
    }
    case "core":
      return state.staleCore
        ? [[{ text: "Claude's side is older than this wisp", style: { fg: "warn" } }], [{ text: "wisp restart", style: { fg: "textMute" } }]]
        : [];
    case "notice":
      if (!state.notice || state.notice.until <= state.now) return [];
      return [[{ text: state.notice.text, style: { fg: state.notice.role } }], ...(state.notice.detail ? [[{ text: state.notice.detail, style: { fg: "textMute" } }]] : [])];
    case "help":
      return [[{ text: `${state.settings.keys.help[0] ?? ""} - keys`, style: { fg: "textMute" } }]];
  }
}

/**
 * What a screen keeps from the bar: the notice, and the connection when it is not healthy. Empty
 * when there is neither.
 */
export function screenAlert(state: State): Line {
  const healthy = state.connection.state === "connected" || state.connection.state === "connecting" || !state.core;
  const groups = [...segmentGroups(state, "notice"), ...(healthy ? [] : segmentGroups(state, "connection"))];
  return joined(groups);
}

/** The open agent's profile's limits. Per backend only from a core that does not say the profile. */
function limitWindows(state: State, agent: AgentView | undefined): LimitWindow[] {
  if (Object.keys(state.profileLimits).length) return state.profileLimits[agent?.profile ?? "default"] ?? [];
  const only = Object.keys(state.limits).length === 1 ? Object.keys(state.limits)[0] : undefined;
  const backend = agent?.backend ?? only;
  return backend ? (state.limits[backend] ?? []) : [];
}

/** Limit windows as meters with their labels and reset times, one group each. */
export function limitGroups(state: State, list: LimitWindow[]): Span[][] {
  const { glyphs } = state.settings;
  const { limits, limitLabels } = state.settings.layout;
  const windows = list.filter((w) => limits.includes(w.name));
  return windows.sort((a, b) => limits.indexOf(a.name) - limits.indexOf(b.name)).map((w) => {
    const left = Math.max(0, Math.min(100, Math.round(100 - w.usedPercent)));
    const bar = meter(left / 100, glyphs, state.settings.layout.meterUsedFirst);
    const group: Span[] = [{ text: `${windowLabel(w.name, limitLabels)} `, style: { fg: "textMute" } }, ...bar.spans, { text: ` ${left}%`, style: { fg: bar.role } }];
    if (w.resetsAt) group.push({ text: ` ${resetTime(w.resetsAt, state.now)}`, style: { fg: "textMute" } });
    return group;
  });
}

/**
 * The model's name for its pill: from a loaded list, else the backend's name. `default` shows the
 * model it resolves to, since "Default (recommended)" says nothing on a pill.
 */
export function modelLabel(state: State, agent: AgentView): string {
  const lists = [state.choices.get(state.open ?? ""), ...state.choices.values()];
  const listed = (id: string) => lists.map((c) => c?.models.find((m) => m.id === id)?.name).find(Boolean);
  const model = agent.model ?? "";
  if (model === "default" && agent.resolved) return listed(agent.resolved) ?? readableModel(agent.resolved);
  return listed(model) ?? agent.modelName ?? model.replace(/^claude-/, "");
}

/** `claude-opus-5-5` as "Opus 5.5", a date suffix dropped. */
export function readableModel(id: string): string {
  const parts = id.replace(/^claude-/, "").replace(/\[.*\]$/, "").split("-").filter((p) => p && !/^\d{8}$/.test(p));
  const words = parts.filter((p) => !/^\d+$/.test(p)).map((p) => p[0]!.toUpperCase() + p.slice(1));
  const version = parts.filter((p) => /^\d+$/.test(p)).join(".");
  return [...words, version].filter(Boolean).join(" ");
}
