import { shortPath } from "../client/places.ts";
import { slotOf } from "./cores.ts";
import { h, type Child } from "./dom.ts";
import type { SessionInfo } from "../protocol.ts";
import type { WebState } from "./state.ts";
import { placesOn } from "./where-to.ts";
export { pickWhere, pickedFolder, whereTo } from "./where-to.ts";

/**
 * One core's computers, each with its folders and the sessions under them. A tap on a folder
 * picks it for the new-session form. A guest sees only its own computer, with no heading.
 */
export function placeList(state: WebState, core: string, row: (s: SessionInfo) => Child): Child[] {
  const list = placesOn(state, core);
  const many = list.length > 1 || slotOf(state, core).welcome?.reach !== "own";
  return list.map((c) => {
    const tags = [c.here && "here", c.guest && "guest", c.away && "away"].filter(Boolean).join(", ");
    return h(
      "div",
      { class: `computer${c.away ? " away" : ""}` },
      many && h("h3", { class: "computer-head" }, h("span", { text: c.name }), tags && h("span", { class: "c-textMute", text: `  (${tags})` })),
      c.folders.map((f) => {
        const picked = state.where?.core === core && state.where.worker === (c.worker ?? "") && state.where.cwd === f.cwd;
        return h(
          "div",
          { class: "folder" },
          h("button", { class: `folder-row${picked ? " picked" : ""}`, "data-place": `${core}\n${c.worker ?? ""}\n${f.cwd}`, text: shortPath(f.cwd, c.home, 48) }),
          h("ul", { class: "rows" }, f.sessions.map(row)),
        );
      }),
    );
  });
}

/** The notice line. */
export function noticeEls(state: WebState): Child[] {
  const n = state.notice;
  return n ? [h("p", { class: `notice ${n.level}`, text: n.text })] : [];
}
