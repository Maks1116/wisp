// The files sheet: every transfer this page was told of, newest first.
import type { FileProgress } from "../protocol.ts";
import { type Child, h } from "./dom.ts";
import { percent, sizeText } from "./files.ts";
import type { WebState } from "./state.ts";

const STATES: Record<FileProgress["state"], { text: string; cls: string }> = {
  waiting: { text: "waiting", cls: "c-textMute" },
  sending: { text: "", cls: "c-accent" },
  done: { text: "done", cls: "c-success" },
  failed: { text: "failed", cls: "c-error" },
};

/** Each transfer: its name, from and to, its size and how it stands. A file that arrived copies its path. */
export function filesRows(state: WebState): Child[] {
  if (!state.transfers.length) return [h("p", { class: "c-textMute none", text: "no files yet" })];
  return [
    h(
      "ul",
      { class: "rows" },
      state.transfers.map((t) => {
        const st = STATES[t.state];
        const how = t.state === "sending" ? `${percent(t)}%` : st.text;
        const path = t.state === "done" ? t.text : undefined;
        return h(
          "li",
          { class: "row" },
          h(
            path ? "button" : "div",
            { class: "row-main file-row", ...(path ? { "data-copy-path": path, "aria-label": `copy ${path}` } : {}) },
            h("span", { class: "row-title" }, t.name, h("span", { class: st.cls, text: `   ${how}` })),
            h("span", { class: "row-sub", text: `${t.from} to ${t.to}   ${sizeText(t.bytes)}` }),
            t.state === "failed" && t.text && h("span", { class: "row-sub c-error", text: t.text }),
            path && h("span", { class: "row-sub", text: path }),
          ),
        );
      }),
    ),
  ];
}
