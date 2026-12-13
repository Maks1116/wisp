import type { SessionId, SessionInfo, Profile, WorkerInfo } from "../protocol.ts";
import type { Conn, SessionView, Welcome, WebState } from "./state.ts";

/** What each core has of its own. The state's fields of these names read the shown core's. */
/** Whether this device lends a folder to the shown core and may use only the sessions there. */
export const ownCore = (state: { welcome?: Welcome }) => state.welcome?.reach === "own";

export const PER_CORE = ["conn", "welcome", "sessions", "open", "views", "profiles", "workers"] as const;
export type Slot = { conn: Conn; welcome?: Welcome; sessions: SessionInfo[]; open?: SessionId; views: Map<SessionId, SessionView>; profiles: Profile[]; workers?: WorkerInfo[] };

const per = new Set<string | symbol>(PER_CORE);
const emptySlot = (): Slot => ({ conn: { state: "off" }, sessions: [], views: new Map(), profiles: [] });

/** The slot of the core `name`, made on first use. With no core shown, a slot that holds nothing. */
export function slotOf(state: WebState, name: string | undefined): Slot {
  if (name === undefined) return (state.slots.get("") ?? state.slots.set("", emptySlot()).get(""))!;
  let slot = state.slots.get(name);
  if (!slot) state.slots.set(name, (slot = emptySlot()));
  return slot;
}

/** Makes the per-core fields of `state` read and write the slot of `state.core`. */
export function holdSlots(state: WebState): WebState {
  for (const key of PER_CORE)
    Object.defineProperty(state, key, {
      get: () => (slotOf(state, state.core) as Record<string, unknown>)[key],
      set: (value) => ((slotOf(state, state.core) as Record<string, unknown>)[key] = value),
      enumerable: true,
    });
  return state;
}

/** The state as one core's link sees it: its own fields are that core's, whichever is shown. */
export function scoped(state: WebState, name: string): WebState {
  return new Proxy(state, {
    get: (target, k) => (per.has(k) ? (slotOf(state, name) as Record<string | symbol, unknown>)[k] : k === "core" ? name : Reflect.get(target, k)),
    set: (target, k, value) => {
      if (per.has(k)) (slotOf(state, name) as Record<string | symbol, unknown>)[k] = value;
      else if (k === "notice" && value && name !== state.core) target.notice = { ...value, text: `${name}: ${value.text}` };
      else if (k !== "core") Reflect.set(target, k, value);
      return true;
    },
  });
}

/** A core's state for its heading, when it is not simply connected. */
export function coreState(conn: Conn, now: number): { text: string; cls: string } | undefined {
  if (conn.state === "connecting") return { text: "connecting", cls: "c-textMute" };
  if (conn.state === "refused") return { text: `refused: ${conn.reason}`, cls: "c-error" };
  if (conn.state === "removed") return { text: "removed this device", cls: "c-error" };
  if (conn.state === "lost") {
    const s = Math.max(0, Math.ceil((conn.retryAt - now) / 1000));
    return { text: `lost: ${conn.reason}, again ${s ? `in ${s}s` : "now"}`, cls: "c-warn" };
  }
  return undefined;
}
