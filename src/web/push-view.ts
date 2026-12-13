import { type Child, h } from "./dom.ts";
import type { PushView } from "./push.ts";
import { KIND_NAMES, type Kinds } from "./push-shapes.ts";

const LABEL: Record<keyof Kinds, string> = {
  needs_you: "Needs you",
  completed: "Finished",
  failed: "Failed",
  limits: "Account limits",
};

const SAID: Record<PushView["status"], string> = {
  off: "Notifications are off.",
  asking: "Answer your browser.",
  "home-screen": "On iPhone and iPad: Share, then Add to Home Screen, and open wisp from there.",
  unsupported: "",
  blocked: "Blocked: allow them in the browser's site settings.",
  on: "Notifications are on.",
  failed: "Notifications could not be turned on:",
};

export function pushSection(view: PushView, cores: string[]): Child[] {
  const s = view.status;
  const sentence =
    s === "unsupported"
      ? (view.reason ?? "")
      : s === "failed"
        ? `${SAID.failed} ${view.reason ?? "no reason was given"}`
        : SAID[s];
  return [
    h("h2", { text: "Notifications" }),
    h("p", { class: `push-state ${s}`, role: "status", text: sentence }),
    s === "off" && view.reason ? h("p", { class: "c-textDim", text: view.reason }) : false,
    (s === "off" || s === "failed") &&
      h("button", { class: "wide", "data-push": "on", text: s === "off" ? "Turn on notifications" : "Try again" }),
    s === "on" &&
      h(
        "ul",
        { class: "rows push-cores" },
        cores.map((name) => h("li", { class: "row", text: `${name}: ${view.cores[name] ?? "not reached yet"}` })),
      ),
    s === "on" &&
      h(
        "div",
        { class: "push-kinds" },
        KIND_NAMES.map((k) =>
          h("button", { class: "toggle", "aria-pressed": String(view.kinds[k]), "data-push-kind": k, text: LABEL[k] }),
        ),
      ),
    s === "on" &&
      h(
        "div",
        { class: "actions" },
        h("button", { "data-push": "test", text: "Send a test" }),
        h("button", { class: "quiet", "data-push": "off", text: "Turn off" }),
      ),
  ];
}
