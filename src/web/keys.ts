// The terminal's keys that mean something on the page, with the terminal's bindings and words.
import { DEFAULTS, DESCRIPTIONS } from "../tui/defaults.ts";
import { closeSheet, type Deps, openSheet } from "./actions.ts";
import { type Child, h } from "./dom.ts";
import type { Sheet } from "./state.ts";

/** Where the page has room for the sidebar beside the pane: tablets and up. A phone gets a drawer. */
export const WIDE = "(min-width: 769px)";

/** The actions the page answers to. A browser keeps some keys, such as ctrl+n, for itself. */
export const PAGE_ACTIONS = [
  "send",
  "newline",
  "cancel",
  "complete",
  "previousSession",
  "nextSession",
  "toggleSidebar",
  "modelPicker",
  "modePicker",
  "profilePicker",
  "answerAllow",
  "answerAlways",
  "answerReject",
  "help",
] as const;
export type PageAction = (typeof PAGE_ACTIONS)[number];

/** A key event as the terminal writes a chord: `alt+up`, `shift+enter`, `y`. */
export function chordOf(e: KeyboardEvent): string {
  const names: Record<string, string> = {
    ArrowUp: "up",
    ArrowDown: "down",
    ArrowLeft: "left",
    ArrowRight: "right",
    Enter: "enter",
    Escape: "escape",
    Tab: "tab",
    PageUp: "pageup",
    PageDown: "pagedown",
    " ": "space",
  };
  let key = names[e.key] ?? e.key.toLowerCase();
  if (e.code.startsWith("Key") && (e.altKey || e.ctrlKey)) key = e.code.slice(3).toLowerCase();
  const mods = [e.ctrlKey && "ctrl", e.altKey && "alt", e.shiftKey && key.length > 1 && "shift"].filter(Boolean);
  return [...mods, key].join("+");
}

/** Where the page binds fewer keys than the terminal: a textarea makes its own new lines. */
const ON_PAGE: Partial<Record<PageAction, string[]>> = { newline: ["shift+enter"], cancel: ["escape"] };

export const chordsOf = (a: PageAction): string[] => ON_PAGE[a] ?? (DEFAULTS.keys as Record<string, string[]>)[a] ?? [];

/** The page action bound to a chord, if any. */
export function actionOf(chord: string): PageAction | undefined {
  return PAGE_ACTIONS.find((a) => chordsOf(a).includes(chord));
}

export function keysScreen(): Child[] {
  return [
    h(
      "ul",
      { class: "keys" },
      PAGE_ACTIONS.map((a) =>
        h(
          "li",
          {},
          h("span", { class: "c-accent key", text: chordsOf(a).join("  ") }),
          h("span", { text: ` - ${a === "cancel" ? "cancel" : DESCRIPTIONS[a]}` }),
        ),
      ),
    ),
  ];
}

/** A phone's gestures and buttons, in place of the keys, in the keys' form. */
const GESTURES: [string, string][] = [
  ["swipe from the left edge", "sessions"],
  ["tap the title", "rename"],
  ["tap the bar", "model, mode, usage"],
  ["/", "commands"],
  ["Picture", "attach pictures"],
  ["tap a call", "fold or unfold"],
  ["copy", "copy an answer"],
  ["back", "close"],
];

export function gesturesList(): Child[] {
  return [
    h(
      "ul",
      { class: "keys gestures" },
      GESTURES.map(([what, does]) =>
        h("li", {}, h("span", { class: "c-accent key", text: what }), h("span", { text: ` - ${does}` })),
      ),
    ),
  ];
}

/** The page's keys outside the prompt: lists that move with the arrows, the pickers, sessions, the sidebar. */
export function listenKeys(d: Deps & { prompt: HTMLTextAreaElement }) {
  const { state, changed, prompt } = d;
  function sidebar() {
    if (matchMedia(WIDE).matches) state.sideHidden = !state.sideHidden;
    else state.drawer = !state.drawer;
    changed();
  }

  /** The session before or after the open one, in the sidebar's order. */
  function stepSession(by: number) {
    const rows = [...document.querySelectorAll<HTMLElement>("#side [data-open]")];
    const at = rows.findIndex((r) => r.closest(".open"));
    const next = rows[at === -1 ? 0 : (at + by + rows.length) % rows.length];
    next?.click();
  }

  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented) return;
    const chord = chordOf(e);
    const typing = (e.target as HTMLElement).matches?.("input, textarea, select");
    // Lists move with the arrows: the sidebar, a picker, the screens' rows.
    if ((chord === "up" || chord === "down") && !typing) {
      const list = (e.target as HTMLElement).closest?.("#side, #sheet, #main");
      if (list) {
        const all = [...list.querySelectorAll<HTMLElement>("button:not([disabled]), summary")].filter(
          (b) => b.offsetParent !== null,
        );
        const at = all.indexOf(e.target as HTMLElement);
        const next = all[at + (chord === "up" ? -1 : 1)];
        if (next) {
          e.preventDefault();
          next.focus();
        }
        return;
      }
    }
    if (chord === "escape" && state.sheet) {
      closeSheet(d);
      prompt.focus();
      return;
    }
    if (chord === "escape" && (state.drawer || state.renaming || state.deleting)) {
      state.drawer = false;
      state.renaming = undefined;
      state.deleting = undefined;
      changed();
      return;
    }
    if (state.deleting && (chord === "y" || chord === "n") && (!typing || !prompt.value)) {
      e.preventDefault();
      document.querySelector<HTMLElement>(`[data-delete="${chord === "y" ? "yes" : "no"}"]`)?.click();
      return;
    }
    const action = actionOf(chord);
    if (action === "help" && (chord !== "?" || !typing)) {
      e.preventDefault();
      state.screen = "keys";
      changed();
    } else if (action === "previousSession" || action === "nextSession") {
      e.preventDefault();
      stepSession(action === "previousSession" ? -1 : 1);
    } else if (action === "toggleSidebar") {
      e.preventDefault();
      sidebar();
    } else if (state.open && (action === "modelPicker" || action === "modePicker" || action === "profilePicker")) {
      e.preventDefault();
      const kind = { modelPicker: "model", modePicker: "mode", profilePicker: "account" }[action] as Sheet["kind"];
      void openSheet(d, kind);
    }
  });
  return { sidebar };
}
