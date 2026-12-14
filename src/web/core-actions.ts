// What the computers screen does: attach, rename and forget a computer, pair, devices and
// introductions, notifications, and the camera for a ticket.
import { unpairFrom } from "../client/channel.ts";
import { confirmed, type Deps, renameCore, startPairing } from "./actions.ts";
import { dropCore } from "./identity.ts";
import { answerOffer, introduce, openDevices, pickCore, startIntroducing } from "./introduce.ts";
import { ticketFromHash } from "./place.ts";
import type { startPush } from "./push.ts";
import { scanTicket } from "./scan.ts";
import { notice } from "./state.ts";

export function coreActions(
  d: Deps & { push: ReturnType<typeof startPush> },
): Record<string, (el: HTMLElement) => unknown> {
  const { state, link, store, keyPair, changed, push } = d;
  let stopScan: (() => void) | undefined;
  return {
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
  };
}
