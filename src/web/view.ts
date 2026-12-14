// Draws the page from the state: each region only when what it shows changed.
import { attachedEls } from "./attach.ts";
import { barEls, barKey } from "./bar.ts";
import { completionEls } from "./complete.ts";
import { h, region } from "./dom.ts";
import { devicesScreen, offerEl } from "./introduce-view.ts";
import { keysScreen } from "./keys.ts";
import { noteEl } from "./note.ts";
import type { pictureStore } from "./pictures.ts";
import { isLocal, type Page } from "./place.ts";
import { canScan } from "./scan.ts";
import { coresScreen, emptyPane, header, pairScreen, sessionsKey, sessionsScreen } from "./screens.ts";
import { drawTurns, queueEls, sheetEl } from "./session.ts";
import { subagentSheet } from "./sheets.ts";
import { running, type WebState } from "./state.ts";
import { usageScreen } from "./usage.ts";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export type ViewDeps = { page: Page; pictures: ReturnType<typeof pictureStore> };

/** Whether the turns showed their end before this draw, so a new line keeps them there. */
let wasOpen: string | undefined;
let sheetTitle: string | undefined;

export function render(state: WebState, d: ViewDeps) {
  const turns = $("turns");
  const inSession = state.screen === "session" && !!state.open;
  const view = inSession ? state.views.get(state.open!) : undefined;
  const info = state.sessions.find((s) => s.id === state.open);
  const title = view?.transcript.title || info?.title;
  const body = document.body;
  body.dataset.screen = state.screen;
  body.classList.toggle("drawer", state.drawer);
  body.classList.toggle("side-hidden", state.sideHidden);
  body.classList.toggle("no-side", state.cores.length === 0);
  region(
    $("top"),
    JSON.stringify([state.screen, title, state.renaming === state.open, state.conn, state.cores.length]),
    () =>
      state.renaming && state.renaming === state.open && inSession
        ? [
            h(
              "form",
              { class: "retitle", "data-retitle": state.open },
              h("input", {
                id: "retitle",
                name: "title",
                value: title ?? "",
                autocomplete: "off",
                "aria-label": "title",
              }),
            ),
          ]
        : header(state, title),
  );
  region($("side"), `${sessionsKey(state)}|${JSON.stringify(state.offers)}|${state.deleting}`, () => [
    ...state.offers.slice(0, 1).map(offerEl),
    ...sessionsScreen(state),
  ]);
  region($("bar"), barKey(state), () => barEls(state));
  $("session").hidden = !inSession;
  $("main").hidden = inSession;
  if (inSession) {
    region(
      $("session-head"),
      JSON.stringify([
        view?.transcript.turns.length === 0 && state.note?.version,
        state.notesHidden,
        state.deleting === state.open,
      ]),
      () => [
        state.deleting === state.open &&
          h(
            "div",
            { class: "confirm" },
            h("span", { class: "c-warn b", text: "delete? " }),
            h("button", { class: "quiet c-error", "data-delete": "yes", text: "y - delete" }),
            h("button", { class: "quiet", "data-delete": "no", text: "n - keep" }),
          ),
        view?.transcript.turns.length === 0 && state.core && noteEl(state, state.core),
      ],
    );
    const near = turns.scrollHeight - turns.scrollTop - turns.clientHeight < 120 || wasOpen !== state.open;
    if (view)
      drawTurns(turns, view, {
        unfolded: state.unfolded,
        profiles: state.profiles,
        marks: view.marks,
        me: state.welcome?.user,
      });
    d.pictures.load(turns);
    region($("attached"), state.attached.map((p) => p.url).join(), () => attachedEls(state));
    if (near) turns.scrollTop = turns.scrollHeight;
    wasOpen = state.open;
    region($("queue"), JSON.stringify(view && Object.values(view.transcript.agents).map((a) => a.queue)), () =>
      queueEls(state),
    );
    region($("prompt-actions"), String(running(state)), () => [
      running(state) && h("button", { class: "quiet c-error", "data-cancel": "1", text: "Cancel" }),
      h("button", { class: "quiet", "data-picture-add": "1", "aria-label": "attach pictures", text: "Picture" }),
      h("button", { class: "primary", "data-send": "1", text: running(state) ? "Queue" : "Send" }),
    ]);
    region($("complete"), JSON.stringify(state.completion ?? null), () => completionEls(state));
    $("complete").hidden = !state.completion;
    $("complete").querySelector(".sel")?.scrollIntoView({ block: "nearest" });
  } else {
    wasOpen = undefined;
    main(state, d);
  }
  if (state.sheet?.kind === "subagents") state.sheet = subagentSheet(state);
  const sheet = region($("sheet"), JSON.stringify(state.sheet ?? null), () =>
    state.sheet ? [sheetEl(state.sheet)] : [],
  );
  // A picker just opened takes the keyboard: its current row, else its first. A live one redrawn keeps it.
  const opened = state.sheet?.title !== sheetTitle;
  sheetTitle = state.sheet?.title;
  if (sheet && state.sheet && opened)
    (
      $("sheet").querySelector<HTMLElement>(".current") ?? $("sheet").querySelector<HTMLElement>("[data-pick]")
    )?.focus();
}

function main(state: WebState, d: ViewDeps) {
  const m = $("main");
  if (state.screen === "pair") {
    const { name: _n, address: _a, ticket: _t, coreName: _c, ...shown } = state.pairing;
    region(m, `pair|${JSON.stringify(shown)}`, () =>
      pairScreen(state, { local: isLocal(d.page), host: d.page.host, scan: canScan() }),
    );
    const ticket = document.getElementById("pair-ticket") as HTMLTextAreaElement | null;
    if (ticket && ticket.value !== (state.pairing.ticket ?? "") && document.activeElement !== ticket)
      ticket.value = state.pairing.ticket ?? "";
  } else if (state.screen === "devices" && state.devices)
    region(m, `devices|${JSON.stringify(state.devices)}`, () => devicesScreen(state));
  else if (state.screen === "usage")
    region(
      m,
      `usage|${JSON.stringify([state.limits, state.profiles, state.core, Math.floor(state.now / 60_000)])}`,
      () => usageScreen(state),
    );
  else if (state.screen === "keys") region(m, "keys", () => keysScreen());
  else if (state.screen === "cores")
    region(m, `cores|${sessionsKey(state)}|${JSON.stringify(state.push)}`, () => coresScreen(state));
  else region(m, `sessions|${sessionsKey(state)}`, () => emptyPane(state));
}
