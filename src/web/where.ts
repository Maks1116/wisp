import { shortPath } from "../client/places.ts";
import type { SessionInfo } from "../protocol.ts";
import { ownCore, slotOf } from "./cores.ts";
import { type Child, h } from "./dom.ts";
import type { WebState } from "./state.ts";
import { placesOn, workersOf } from "./where-to.ts";

export { pickedFolder, pickWhere, whereTo } from "./where-to.ts";

/** A guest sees only its own computer, with no heading. */
export function placeList(state: WebState, core: string, row: (s: SessionInfo) => Child): Child[] {
  const list = placesOn(state, core);
  const many = list.length > 1 || slotOf(state, core).welcome?.reach !== "own";
  const guest = ownCore(slotOf(state, core));
  return list.map((c) => {
    const tags = [c.here && "here", c.guest && "guest", c.away && "away"].filter(Boolean).join(", ");
    // A guest makes folders on its own computer only.
    const may = !c.away && (!guest || c.here);
    const root = c.worker ? workersOf(state, core).find((w) => w.name === c.worker)?.root : c.home;
    return h(
      "div",
      { class: `computer${c.away ? " away" : ""}` },
      many &&
        h(
          "h3",
          { class: "computer-head" },
          h("span", { text: c.name }),
          tags && h("span", { class: "c-textMute", text: `  (${tags})` }),
          may && root && newFolderButton(core, c.worker, root),
        ),
      newFolderForm(state, core, c.worker, undefined),
      c.folders.map((f) => {
        const picked =
          state.where?.core === core && state.where.worker === (c.worker ?? "") && state.where.cwd === f.cwd;
        return h(
          "div",
          { class: "folder" },
          h("button", {
            class: `folder-row${picked ? " picked" : ""}`,
            "data-place": `${core}\n${c.worker ?? ""}\n${f.cwd}`,
            text: shortPath(f.cwd, c.home, 48),
          }),
          picked && !c.away && newSessionRow(core, c.worker, f.cwd),
          picked && may && newFolderButton(core, c.worker, f.cwd),
          newFolderForm(state, core, c.worker, f.cwd),
          h("ul", { class: "rows" }, f.sessions.map(row)),
        );
      }),
    );
  });
}

export function noticeEls(state: WebState): Child[] {
  const n = state.notice;
  return n ? [h("span", { class: `seg notice ${n.level}`, role: "status", text: n.text })] : [];
}

const placeOf = (core: string, worker: string | undefined, cwd: string) => `${core}\n${worker ?? ""}\n${cwd}`;

/** On a phone, a picked folder's first row starts a session in it: no path to type. */
function newSessionRow(core: string, worker: string | undefined, cwd: string): Child {
  return h("button", {
    class: "quiet folder-action phone-only",
    "data-create-here": placeOf(core, worker, cwd),
    text: "New session here",
  });
}

function newFolderButton(core: string, worker: string | undefined, cwd: string): Child {
  return h("button", {
    class: "quiet new-folder folder-action",
    "data-new-folder": placeOf(core, worker, cwd),
    text: "New folder",
  });
}

/** The name of a new folder, under the row it was asked from. `cwd` undefined: under the computer's heading. */
function newFolderForm(state: WebState, core: string, worker: string | undefined, cwd: string | undefined): Child {
  const asked = state.newFolder;
  if (!asked || asked.core !== core || asked.worker !== (worker ?? "") || asked.underFolder !== (cwd !== undefined)) {
    return false;
  }
  if (cwd !== undefined && asked.cwd !== cwd) return false;
  return h(
    "form",
    { class: "new-folder-form", "data-make-folder": placeOf(core, worker, asked.cwd) },
    h("label", { for: "new-folder-name", text: `New folder in ${asked.cwd}` }),
    h("input", {
      id: "new-folder-name",
      name: "name",
      placeholder: "name, or a/b",
      autocomplete: "off",
      autocapitalize: "off",
      spellcheck: "false",
    }),
    h(
      "div",
      { class: "actions" },
      h("button", { class: "primary", type: "submit", text: "Make" }),
      h("button", { type: "button", "data-new-folder-cancel": "1", text: "Cancel" }),
    ),
  );
}
