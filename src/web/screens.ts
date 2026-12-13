import { whereField, whereRoot } from "./where.ts";
import { groupCode } from "../client/channel.ts";
import type { SessionInfo } from "../protocol.ts";
import { h, type Child } from "./dom.ts";
import { pushSection } from "./push-view.ts";
import { connText, type WebState } from "./state.ts";
import { coreState, ownCore, slotOf } from "./cores.ts";
import { LEND_ELSEWHERE } from "../client/reach.ts";

/** The connection line, always on screen, with a way to the cores. */
export function header(state: WebState): Child[] {
  return [
    h("button", { class: "brand", "data-go": "cores" }, h("img", { class: "mark", src: "mark.svg", alt: "" }), "wisp"),
    h("span", { class: `conn ${state.conn.state}`, role: "status", text: connText(state) }),
    state.conn.state === "refused" && h("span", { class: "conn-why", text: state.conn.reason }),
  ];
}

export function coresScreen(state: WebState): Child[] {
  return [
    h("h1", { text: "Cores" }),
    state.cores.length === 0 && h("p", { class: "c-textDim", text: "This browser has not paired with a core yet." }),
    h(
      "ul",
      { class: "rows" },
      state.cores.map((c) =>
        h(
          "li",
          { class: "row" },
          h("button", { class: "row-main", "data-attach": c.name }, h("span", { class: "row-title", text: c.name }), h("span", { class: "row-sub", text: `${coreState(slotOf(state, c.name).conn, state.now)?.text ?? "connected"}   key ${c.key.slice(0, 12)}` })),
          !ownCore(slotOf(state, c.name)) && h("button", { class: "quiet", "data-devices": c.name, text: "devices" }),
          h("button", { class: "quiet", "data-rename": c.name, text: "rename" }),
          h("button", { class: "quiet", "data-forget": c.name, text: "forget" }),
        ),
      ),
    ),
    h("button", { class: "wide", "data-go": "pair", text: "Pair a core" }),
    state.cores.length > 0 && h("section", { class: "push" }, pushSection(state.push, state.cores.map((c) => c.name))),
  ];
}

/** Ticket first, the camera where the browser can read QR codes, the code as the fallback. */
export function pairScreen(state: WebState, opts: { local: boolean; host: string; scan: boolean }): Child[] {
  const p = state.pairing;
  if (p.confirm)
    return [
      h("h1", { text: "Check the code" }),
      h("p", { class: "big-code", text: groupCode(p.confirm) }),
      h("p", { text: `Did ${p.coreLabel ?? "the core"} show ${groupCode(p.confirm)}, and did you approve it there?` }),
      h("div", { class: "choices" }, h("button", { class: "choice allow", "data-confirm": "yes", text: "Yes, it showed this code and I approved it" }), h("button", { class: "choice reject", "data-confirm": "no", text: "No" })),
    ];
  return [
    h("h1", { text: "Pair this browser" }),
    !opts.local && h("p", { class: "warning", text: `This page was loaded from ${opts.host}. Whoever runs it could change this page.` }),
    h("label", { for: "pair-name", text: "This device's name" }),
    h("input", { id: "pair-name", "data-field": "name", value: p.name, autocomplete: "off", autocapitalize: "off" }),
    h("label", { for: "pair-core", text: "A name for the core, as you will see it here" }),
    h("input", { id: "pair-core", "data-field": "coreName", value: p.coreName, placeholder: "from its address", autocomplete: "off" }),
    h("label", { for: "pair-ticket", text: "Ticket, from the core's devices screen" }),
    h("textarea", { id: "pair-ticket", "data-field": "ticket", rows: "3", placeholder: "wisp1:...", autocomplete: "off", autocapitalize: "off", spellcheck: "false" }, p.ticket ?? ""),
    h("div", { class: "actions" }, h("button", { class: "primary", "data-pair": "ticket", disabled: p.busy, text: "Pair" }), opts.scan && h("button", { "data-scan": "1", disabled: p.busy, text: "Scan the QR code" })),
    h("video", { class: "scan", muted: true, playsinline: true, hidden: !p.scanning }),
    h("details", { class: "fallback" }, h("summary", { text: "No ticket? Pair by code" }),
      h("label", { for: "pair-address", text: opts.local ? "The core's address, such as 192.168.1.20:7420" : "The core's key, from its settings under Remote" }),
      h("input", { id: "pair-address", "data-field": "address", value: p.address, autocomplete: "off", autocapitalize: "off", spellcheck: "false" }),
      h("button", { "data-pair": "code", disabled: p.busy, text: "Ask to pair" }),
    ),
    p.code && h("p", { class: "big-code", text: groupCode(p.code) }),
    p.code && h("p", { class: "c-textDim", text: "Approve this device on the core's devices screen if it shows the same code." }),
    p.busy && !p.code && h("p", { class: "c-textMute", text: "pairing" }),
    p.error && h("p", { class: "c-error", role: "alert", text: p.error }),
  ];
}

const ago = (ms: number, now: number) => {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  return s < 60 ? "now" : s < 3600 ? `${Math.floor(s / 60)} min` : s < 86400 ? `${Math.floor(s / 3600)} h` : `${Math.floor(s / 86400)} d`;
};

export function stateOf(s: SessionInfo): { text: string; cls: string } {
  if (s.agents.some((a) => a.waiting)) return { text: "needs you", cls: "c-warn" };
  if (s.agents.some((a) => a.state === "working")) return { text: "working", cls: "c-accent" };
  if (s.agents.some((a) => a.state === "failed")) return { text: "failed", cls: "c-error" };
  return { text: "", cls: "" };
}

export const shortPath = (path: string, home = "") => (home && path.startsWith(home) ? `~${path.slice(home.length)}` : path);

/** Every core's sessions under its heading, the core shown first, then a new session on any connected one. */
export function sessionsScreen(state: WebState): Child[] {
  const order = [...state.cores].sort((a, b) => Number(b.name === state.core) - Number(a.name === state.core));
  const live = state.cores.filter((c) => slotOf(state, c.name).conn.state === "connected");
  const here = slotOf(state, state.core).welcome;
  // A device that lends a folder starts sessions only there, from the computer that lends it.
  if (ownCore(slotOf(state, state.core))) return [h("h1", { text: "Sessions" }), ...order.map((core) => coreSessions(state, core.name)), h("p", { class: "c-textDim", text: LEND_ELSEWHERE })];
  return [
    h("h1", { text: "Sessions" }),
    ...order.map((core) => coreSessions(state, core.name)),
    live.length > 0 &&
      h("form", { class: "new", "data-create": "1" },
        live.length > 1 && h("label", { for: "new-core", text: "New session on" }),
        live.length > 1 && h("select", { id: "new-core", name: "core" }, live.map((c) => h("option", { value: c.name, selected: c.name === state.core, text: c.name }))),
        live.length === 1 && h("input", { type: "hidden", name: "core", value: live[0]!.name }),
        ...whereField(state),
        h("label", { for: "new-cwd", text: "New session in" }),
        h("input", { id: "new-cwd", name: "cwd", value: whereRoot(state) ?? here?.cwd ?? "", placeholder: "the core's folder when empty", autocomplete: "off", autocapitalize: "off", spellcheck: "false" }),
        h("div", { class: "actions" }, here && h("button", { type: "button", "data-folder": here.cwd, text: "core's folder" }), here && h("button", { type: "button", "data-folder": here.home, text: "home" }), h("button", { class: "primary", type: "submit", text: "Create" })),
      ),
  ];
}

function coreSessions(state: WebState, name: string): Child {
  const slot = slotOf(state, name);
  const home = slot.welcome?.home ?? "";
  const list = slot.sessions.filter((s) => !s.archived).sort((a, b) => b.updatedAt - a.updatedAt);
  const how = coreState(slot.conn, state.now);
  return h(
    "section",
    { class: "core-group", "data-core-group": name },
    h("h2", { class: "core-head" }, h("span", { text: name }), how && h("span", { class: `core-state ${how.cls}`, text: how.text })),
    slot.conn.state === "connected" && list.length === 0 && h("p", { class: "c-textDim", text: "No sessions yet." }),
    h(
      "ul",
      { class: "rows" },
      list.map((s) => {
        const st = stateOf(s);
        return h(
          "li",
          { class: "row" },
          h("button", { class: "row-main", "data-open": s.id, "data-core": name }, h("span", { class: "row-title", text: s.title || "untitled" }), h("span", { class: "row-sub", text: shortPath(s.cwd, home) })),
          h("span", { class: "row-side" }, st.text && h("span", { class: st.cls, text: st.text }), h("span", { class: "c-textMute", text: ago(s.updatedAt, state.now) })),
        );
      }),
    ),
  );
}

/** What the sessions screen shows, to redraw it only when that changes. */
export function sessionsKey(state: WebState): string {
  const slots = state.cores.map((c) => slotOf(state, c.name));
  const tick = slots.some((s) => s.conn.state === "lost") ? 1000 : 60_000;
  return JSON.stringify([state.core, Math.floor(state.now / tick), state.cores.map((c, i) => [c.name, slots[i]!.conn, slots[i]!.sessions, slots[i]!.welcome?.cwd, slots[i]!.workers]), state.where]);
}
