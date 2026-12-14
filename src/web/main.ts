import { channel, STAGGER_MS, unpairFrom, withCore } from "../client/channel.ts";
import type { KnownCore } from "../client/cores.ts";
import { closeSheet, confirmed, type Deps, openSheet, picked, renameCore, send, startPairing } from "./actions.ts";
import { startAttach } from "./attach.ts";
import { indexedStore } from "./idb.ts";
import { deviceKeyPair, dropCore, readStored } from "./identity.ts";
import { answerOffer, introduce, offered, openDevices, pickCore, startIntroducing } from "./introduce.ts";
import { listenKeys } from "./keys.ts";
import { startLink } from "./link.ts";
import { pictureStore } from "./pictures.ts";
import { type Page, ticketFromHash } from "./place.ts";
import { startPrompt } from "./prompting.ts";
import { startPush } from "./push.ts";
import { browserPlatform } from "./push-browser.ts";
import { openTarget, shortKey } from "./push-shapes.ts";
import { scanTicket } from "./scan.ts";
import { subagentPath } from "./sheets.ts";
import { initialState, notice, type Sheet } from "./state.ts";
import { memoryStore, type Store } from "./store.ts";
import { answers } from "./turns.ts";
import { render as draw } from "./view.ts";
import { pickWhere, whereTo } from "./where.ts";
import type { OpenMessage } from "./worker.ts";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function takeTicket(): string | undefined {
  if (!location.hash) return undefined;
  const ticket = ticketFromHash(location.hash);
  history.replaceState(null, "", location.pathname + location.search);
  return ticket;
}

function takeTarget(): { core: string; session?: string } | undefined {
  const q = new URLSearchParams(location.search);
  return openTarget(q.get("core"), q.get("session"));
}

async function boot(fromLink: string | undefined, target: ReturnType<typeof takeTarget>) {
  const page: Page = {
    protocol: location.protocol,
    host: location.host,
    local: document.querySelector('meta[name="wisp-served"]')?.getAttribute("content") === "local",
  };
  let store: Store;
  let kept = true;
  try {
    store = await indexedStore();
  } catch {
    store = memoryStore();
    kept = false;
  }
  const keyPair = await deviceKeyPair(store);
  const read = await readStored(store);
  const state = initialState(location.origin, read.cores);
  for (const line of read.skipped) notice(state, line, "warn");
  let queued = false;
  const attaching = startAttach(state, () => changed());
  const pictures = pictureStore((path) =>
    state.open
      ? (link.request({ type: "read_image", session: state.open, path }) as Promise<
          { mime: string; data: string } | undefined
        >)
      : Promise.resolve(undefined),
  );
  const changed = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      render();
    });
  };
  const link = startLink(state, {
    dial: (core) => channel(core, keyPair, "wisp web", STAGGER_MS, "forget it in the list of cores"),
    changed,
    connected: (core) => void push.connected(core),
    introduced: (via, by, cores) => {
      offered(state, via, by, cores);
      changed();
    },
  });
  const ask = (core: KnownCore, body: object) =>
    link.connected(core.name)
      ? link.ask(body, core.name)
      : withCore(core, keyPair, "wisp web", (c) => c.request(body as never));
  const push = startPush({
    view: state.push,
    cores: () => state.cores,
    store,
    platform: browserPlatform(),
    base: new URL("./", location.href).href,
    ask,
    said: (text, level) => {
      notice(state, text, level);
      changed();
    },
    changed,
  });
  /** Shows a core's session, or its list, attaching it first when another is attached. */
  const show = (short: string, session?: string) => {
    const core = state.cores.find((c) => c.key.startsWith(short));
    if (!core) return false;
    if (state.core !== core.name) link.attachCore(core.name);
    void store.set("last", core.name);
    if (session) void link.open(session);
    else state.screen = "sessions";
    changed();
    return true;
  };
  const d: Deps = { state, link, store, keyPair, page, changed };
  const cmd = { ...d, open: (session: string) => link.open(session), sidebar: () => keys.sidebar() };
  if (!kept) notice(state, "This browser keeps nothing: pairing ends on reload.", "warn", 15_000);

  if (fromLink) {
    state.pairing.ticket = fromLink;
    state.screen = "pair";
  } else if (target && show(target.core, target.session)) {
    state.screen = target.session ? "session" : "sessions";
  } else if (state.cores.length) {
    const last = await store.get<string>("last");
    link.attachCore(state.cores.find((c) => c.name === last)?.name ?? state.cores[0]!.name);
    state.screen = "sessions";
  }

  link.connectAll();
  const turns = $("turns");
  const prompt = $<HTMLTextAreaElement>("prompt");
  let stopScan: (() => void) | undefined;
  let wasOpen: string | undefined;
  // When the keyboard shrinks the transcript, one that showed its end keeps showing it.
  let pinned = true;
  turns.addEventListener(
    "scroll",
    () => {
      pinned = turns.scrollHeight - turns.scrollTop - turns.clientHeight < 120;
    },
    { passive: true },
  );
  new ResizeObserver(() => {
    if (pinned) turns.scrollTop = turns.scrollHeight;
  }).observe(turns);

  function address() {
    const core = state.cores.find((c) => c.name === state.core);
    const want =
      state.screen === "session" && state.open && core
        ? `?${new URLSearchParams({ core: shortKey(core.key), session: state.open })}`
        : "";
    if (location.search !== want) history.replaceState(null, "", location.pathname + want);
  }
  function seen() {
    const core = state.cores.find((c) => c.name === state.core);
    if (core && state.open && document.visibilityState === "visible") void push.seen(core, state.open);
  }

  function showCard(id: string) {
    state.sheet = undefined;
    for (const around of subagentPath(state, id)) state.unfolded.add(`sub-${around}`);
    render();
    document.querySelector(`details[data-fold="sub-${CSS.escape(id)}"]`)?.scrollIntoView({ block: "start" });
  }

  function render() {
    state.now = Date.now();
    address();
    if (state.notice && state.notice.until < state.now) state.notice = undefined;
    draw(state, { page, pictures });
    if (state.screen === "session" && wasOpen !== state.open) seen();
    wasOpen = state.screen === "session" ? state.open : undefined;
  }

  /** Scrolls to a tool call, opening it and the subagents around it. */
  function showCall(call: string) {
    state.sheet = undefined;
    state.unfolded.add(call);
    render();
    document.querySelector(`details[data-fold="${CSS.escape(call)}"]`)?.scrollIntoView({ block: "start" });
  }

  const actions: Record<string, (el: HTMLElement) => unknown> = {
    newFolder: (el) => {
      const [core, worker, cwd] = el.dataset.newFolder!.split("\n") as [string, string, string];
      state.newFolder = { core, worker, cwd, underFolder: !el.closest(".computer-head") };
      changed();
      document.getElementById("new-folder-name")?.focus();
    },
    newFolderCancel: () => {
      state.newFolder = undefined;
      changed();
    },
    noteHide: (el) => {
      state.notesHidden = [...state.notesHidden, el.dataset.noteHide!];
      changed();
    },
    noteShow: (el) => {
      state.notesHidden = state.notesHidden.filter((v) => v !== el.dataset.noteShow);
      changed();
    },
    go: (el) => {
      state.screen = el.dataset.go as typeof state.screen;
      state.drawer = false;
      changed();
    },
    drawer: (el) => {
      state.drawer = el.dataset.drawer !== "0" && !state.drawer;
      changed();
    },
    copy: async (el) => {
      const around = el.parentElement;
      const text =
        el.dataset.copy === "code" ? around?.querySelector("pre")?.textContent : around && answers.get(around);
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text.trim());
        el.classList.add("done");
        setTimeout(() => el.classList.remove("done"), 1500);
      } catch {
        notice(state, "the browser did not allow copying", "warn");
        changed();
      }
    },
    complete: (el) => typed.choose(Number(el.dataset.complete)),
    refreshLimits: async () => {
      notice(state, "refreshing");
      changed();
      await link.request({ type: "refresh_limits" });
    },
    delete: async (el) => {
      const session = state.deleting;
      state.deleting = undefined;
      changed();
      if (el.dataset.delete !== "yes" || !session) return;
      if (await link.request({ type: "delete_session", session })) {
        state.screen = "sessions";
        changed();
      }
    },
    place: (el) => {
      pickWhere(state, ...(el.dataset.place!.split("\n") as [string, string, string]));
      changed();
    },
    attach: (el) => {
      link.attachCore(el.dataset.attach!);
      void store.set("last", el.dataset.attach);
      state.screen = "sessions";
      changed();
    },
    rename: (el) => {
      const to = window.prompt(`A new name for ${el.dataset.rename}`, el.dataset.rename);
      if (to !== null) return renameCore(d, el.dataset.rename!, to);
    },
    forget: async (el) => {
      const name = el.dataset.forget!;
      const core = state.cores.find((c) => c.name === name);
      if (!core || !confirm(`Forget ${name}?`)) return;
      link.detachCore(name);
      notice(state, `forgetting ${name}`);
      changed();
      await push.forget(core);
      const told = await unpairFrom(core, keyPair, "wisp web");
      state.cores = await dropCore(store, name);
      notice(
        state,
        told ? `forgot ${name}` : `forgot ${name}, which was not reached and may still list this device`,
        told ? "info" : "warn",
        12_000,
      );
      changed();
    },
    pair: (el) => startPairing(d, el.dataset.pair as "ticket" | "code"),
    devices: (el) => openDevices(d, el.dataset.devices!),
    introduceDevice: (el) => startIntroducing(d, el.dataset.introduceDevice!),
    pickCore: (el) => pickCore(d, el.dataset.pickCore!),
    introduce: () => introduce(d),
    introduceBack: () => {
      if (state.devices) state.devices.introduce = undefined;
      changed();
    },
    offer: (el) => answerOffer(d, el.dataset.offer === "yes"),
    push: (el) => {
      const what = el.dataset.push;
      if (what === "on") return push.turnOn();
      if (what === "off") return push.turnOff();
      const core =
        state.cores.find((c) => c.name === state.core) ?? state.cores.find((c) => state.push.cores[c.name] === "on");
      if (core) return push.test(core);
    },
    pushKind: (el) => push.toggle(el.dataset.pushKind as "needs_you"),
    confirm: (el) => confirmed(d, el.dataset.confirm === "yes"),
    scan: async () => {
      stopScan?.();
      state.pairing.scanning = true;
      changed();
      await new Promise((r) => requestAnimationFrame(r));
      try {
        stopScan = await scanTicket(document.querySelector<HTMLVideoElement>("video.scan")!, (text) => {
          const ticket = text.startsWith("wisp1:")
            ? text
            : ticketFromHash(text.includes("#") ? text.slice(text.indexOf("#")) : "");
          if (!ticket) return false;
          state.pairing.ticket = ticket;
          state.pairing.scanning = false;
          void startPairing(d, "ticket");
          return true;
        });
      } catch (error) {
        state.pairing.scanning = false;
        state.pairing.error = `The camera is not available: ${(error as Error).message}`;
        changed();
      }
    },
    open: (el) => {
      state.drawer = false;
      state.completion = undefined;
      state.renaming = undefined;
      state.deleting = undefined;
      if (el.dataset.open !== state.open) state.options = undefined;
      return link.open(el.dataset.open!, el.dataset.core);
    },
    folder: (el) => {
      $<HTMLInputElement>("new-cwd").value = el.dataset.folder!;
    },
    sheet: (el) => openSheet(d, el.dataset.sheet as Sheet["kind"]),
    pick: (el) => {
      if (state.sheet?.kind === "subagents") return showCard(el.dataset.pick!);
      if (state.sheet?.kind === "changes") return showCall(el.dataset.pick!);
      return picked(d, el.dataset.pick!);
    },
    close: () => closeSheet(d),
    ask: (el) =>
      link.request({ type: "answer", session: state.open!, ask: el.dataset.ask!, choice: el.dataset.choice! }),
    unqueue: (el) => link.request({ type: "unqueue", session: state.open!, queued: el.dataset.unqueue! }),
    cancel: () => link.request({ type: "cancel", session: state.open! }),
    send: async () => {
      const text = prompt.value;
      const images = attaching.ready(text);
      if (images && (await send(d, text, images))) {
        if (prompt.value === text) prompt.value = "";
        if (images.length) attaching.clear();
        state.draft = "";
      }
    },
  };

  document.addEventListener("click", (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>(
      "[data-go],[data-attach],[data-rename],[data-forget],[data-pair],[data-confirm],[data-scan],[data-open]," +
        "[data-folder],[data-sheet],[data-pick],[data-close],[data-ask],[data-unqueue],[data-cancel],[data-send]," +
        "[data-push],[data-push-kind],[data-devices],[data-introduce-device],[data-pick-core],[data-introduce]," +
        "[data-introduce-back],[data-offer],[data-place],[data-note-hide],[data-note-show],[data-new-folder]," +
        "[data-new-folder-cancel],[data-drawer],[data-copy],[data-complete],[data-refresh-limits],[data-delete]",
    );
    if (!el) return;
    const name = Object.keys(actions).find((k) => k in el.dataset);
    if (name) void actions[name]!(el);
  });
  document.addEventListener("input", (e) => {
    const el = e.target as HTMLInputElement;
    const field = el.dataset.field as "name" | "address" | "ticket" | "coreName" | undefined;
    if (field) state.pairing[field] = el.value;
    if (el === (prompt as unknown)) {
      state.draft = el.value;
      if (state.dismissed !== el.value) state.dismissed = undefined;
      void typed.complete();
    }
  });
  async function makeFolder(place: string, name: string) {
    const [core, worker, parent] = place.split("\n") as [string, string, string];
    if (!name) return;
    const made = await link.request({ type: "make_folder", parent, name, ...(worker ? { worker } : {}) }, core);
    if (!made) return;
    state.newFolder = undefined;
    pickWhere(state, core, worker, made.cwd);
    changed();
  }

  document.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = new FormData(e.target as HTMLFormElement);
    const retitle = (e.target as HTMLElement).dataset.retitle;
    if (retitle) {
      const title = form.get("title")?.toString().trim();
      state.renaming = undefined;
      changed();
      if (title) await link.request({ type: "set_title", session: retitle, title });
      return;
    }
    const making = (e.target as HTMLElement).dataset.makeFolder;
    if (making) return makeFolder(making, form.get("name")?.toString().trim() ?? "");
    const core = form.get("core")?.toString();
    if (core && core !== state.core) link.attachCore(core);
    const cwd = form.get("cwd")?.toString().trim() || state.welcome?.cwd;
    if (!cwd) return;
    const on = state.core;
    const where = whereTo(state, on, form.get("worker")?.toString() ?? "", cwd);
    if ("problem" in where) {
      notice(state, where.problem, "warn");
      changed();
      return;
    }
    const made = await link.request({ type: "create_session", cwd, ...where }, on);
    if (made) await link.open(made.session.id, on);
  });
  document.addEventListener(
    "toggle",
    (e) => {
      const id = (e.target as HTMLElement).dataset?.fold;
      if (!id) return;
      const open = (e.target as HTMLDetailsElement).open;
      if (open === state.unfolded.has(id)) return;
      if (open) state.unfolded.add(id);
      else state.unfolded.delete(id);
      changed();
    },
    true,
  );
  const typed = startPrompt({
    ...cmd,
    prompt,
    send: () => actions.send!(prompt),
    cancel: () => actions.cancel!(prompt),
  });
  const keys = listenKeys({ ...d, prompt });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    void link.wake();
    seen();
  });
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", (e) => {
      const m = e.data as OpenMessage | { type: "wisp-resubscribed" };
      const target = m?.type === "wisp-open" ? openTarget(m.core, m.session) : undefined;
      if (target) show(target.core, target.session);
      if (m?.type === "wisp-resubscribed")
        for (const core of state.cores.filter((c) => link.connected(c.name))) void push.connected(core);
    });
    navigator.serviceWorker.startMessages();
  }
  void push.boot();
  addEventListener("online", () => void link.wake());
  document.addEventListener("resume", () => void link.wake());
  addEventListener("pageshow", (e) => {
    if ((e as PageTransitionEvent).persisted) void link.wake();
  });
  setInterval(() => {
    if (state.conn.state === "lost" || state.screen === "sessions" || state.notice) changed();
  }, 1000);
  render();
}

const fromLink = takeTicket();
boot(fromLink, takeTarget()).catch((error: unknown) => {
  const shown = document.createElement("p");
  shown.className = "c-error boot-failed";
  shown.setAttribute("role", "alert");
  shown.textContent = `wisp could not start here: ${(error as Error)?.message ?? String(error)}`;
  document.getElementById("main")?.replaceChildren(shown);
});
