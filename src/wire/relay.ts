// Shared by the relay and the core: the relay's paths, its control messages and its close codes.
import { toHex } from "./bytes.ts";

/**
 * The prologue of the handshake a core runs with the relay on its control connection. The device
 * channel's is empty, so a relay handshake can never pass as a device's, nor the reverse.
 */
export const RELAY_PROLOGUE = new TextEncoder().encode("wisp relay control 1");

/** Where a device dials: `/c/<core key in hex>`. */
export const DEVICE_PATH = "/c/";
/** The core's control connection. */
export const CONTROL_PATH = "/core";
/** A core's data connection for one waiting device: `/core/data/<id>`. */
export const DATA_PATH = "/core/data/";

/** Close codes the relay uses, with the reasons it gives. */
export const RELAY_CLOSE = {
  notConnected: { code: 4404, reason: "the core is not connected" },
  replaced: { code: 4409, reason: "another connection proved the same key" },
  tooMany: { code: 4429, reason: "too many connections: wait a while" },
  notPickedUp: { code: 4408, reason: "the core did not pick up in time" },
  notAllowed: { code: 4403, reason: "this relay serves other cores only" },
  idle: { code: 4000, reason: "idle too long" },
  tooFast: { code: 4413, reason: "more than the relay can hold for this connection" },
} as const;

/**
 * Relay to core, on the control channel, one JSON line each: a device waits under `id`, which the
 * core names on a fresh data connection. `address` is the device's address as the relay saw it:
 * the relay's word only.
 */
export type RelayNotice = { type: "device"; id: string; address: string };

/** The address a device dials for `coreKey` through the relay at `relay` (`ws://` or `wss://`). */
export function relayDeviceUrl(relay: string, coreKey: Uint8Array): string {
  return `${relay.replace(/\/+$/, "")}${DEVICE_PATH}${toHex(coreKey)}`;
}

/** Whether `text` is a relay address a core can use: `ws://` or `wss://`, a host, no path beyond `/`. */
export function relayUrlProblem(text: unknown): string | undefined {
  if (typeof text !== "string") return "remote.relay should be a wss:// address";
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return "remote.relay should be a wss:// address";
  }
  if (url.protocol !== "wss:" && url.protocol !== "ws:") return "remote.relay should start with wss://";
  if (url.pathname !== "/" || url.search || url.hash || url.username || url.password) return "remote.relay should be only wss:// and a host";
  return undefined;
}
