import { osName } from "../client/workers.ts";
import { slotOf } from "./cores.ts";
import { h, type Child } from "./dom.ts";
import type { WebState } from "./state.ts";
import { workersOf } from "./where-to.ts";
export { chooseWhere, whereRoot } from "./where-to.ts";

/** The new-session form's "where": this machine, then each worker the shown core has connected now. */
export function whereField(state: WebState): Child[] {
  const workers = workersOf(state, state.core);
  if (!workers.length) return [];
  return [
    h("label", { for: "new-where", text: "Where" }),
    h(
      "select",
      { id: "new-where", name: "worker" },
      h("option", { value: "", "data-root": slotOf(state, state.core).welcome?.cwd ?? "", text: "this machine" }),
      workers.map((w) => h("option", { value: w.name, "data-root": w.root, selected: state.where?.core === state.core && state.where?.worker === w.name, text: `${w.name}  ${osName(w.os)}  ${w.root}` })),
    ),
  ];
}

/** The folder field follows the chosen place: its root, or the core's own folder. */
export function whereChanged(el: HTMLSelectElement, folder: HTMLInputElement) {
  const root = el.selectedOptions[0]?.dataset.root;
  if (root !== undefined) folder.value = root;
}

export { whereTo } from "./where-to.ts";

/** The notice line. A worker that joined is a button: a tap opens the new-session form on it. */
export function noticeEls(state: WebState): Child[] {
  const n = state.notice;
  if (!n) return [];
  if (!n.act) return [h("p", { class: `notice ${n.level}`, text: n.text })];
  return [h("button", { class: `notice ${n.level}`, "data-go": "sessions", "data-where": `${n.act.core}\n${n.act.worker}`, text: `${n.text}   tap - session there` })];
}
