import { PROTOCOL } from "../protocol.ts";
import { fromHex, toHex } from "../wire/bytes.ts";
import { dial, DialError, type Dialled } from "../wire/dial.ts";
import { decodeTicket } from "../wire/pairing.ts";
import type { KeyPair } from "../wire/noise.ts";
import { connectOver, type Dial } from "./lines.ts";
import type { KnownCore } from "./cores.ts";

/** A core answered with another key than the one pinned. Never retried and never bypassed. */
export class KeyMismatch extends Error {}

/** What to say when a paired core's key changed: the two causes, and the only way forward. */
export function mismatchText(core: KnownCore, url: string, got: string, forget = `run wisp cores forget ${core.name}`): string {
  return [
    `The core "${core.name}" at ${url} answered with a different key than the one this device pinned when it paired.`,
    `pinned   ${core.key}`,
    `answered ${got}`,
    "Either the core was reinstalled and made a new key, or someone between here and there is posing as it.",
    `wisp will not connect. If you reinstalled the core yourself, ${forget}, then pair again.`,
  ].join("\n");
}

/** A code as dial worked it out, in groups for reading aloud: fours when it splits evenly, else threes. */
export function groupCode(code: string): string {
  const size = code.length % 4 === 0 ? 4 : 3;
  return code.replace(new RegExp(`(\\d{${size}})(?=\\d)`, "g"), "$1 ");
}

/** `host:port` or a `ws://` address, as a URL to dial. */
export function wsUrl(address: string): string {
  if (/^wss?:\/\//.test(address)) return address;
  return `ws://${address}/`;
}

/** How long to wait on one address before also trying the next. */
export const STAGGER_MS = 250;

/**
 * Opens the first address that answers: each starts `stagger` after the one before, or as soon
 * as all before it failed. Later winners are closed. An error `fatal` says is final ends it all.
 */
export function firstOpen<T>(urls: string[], open: (url: string) => Promise<T>, close: (t: T) => void, fatal: (error: unknown) => boolean, stagger = STAGGER_MS): Promise<{ url: string; opened: T }> {
  return new Promise((resolve, reject) => {
    let done = false;
    let started = 0;
    let failed = 0;
    let last: unknown = new Error("there is no address to dial");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = () => {
      clearTimeout(timer);
      if (done || started >= urls.length) return;
      const url = urls[started++]!;
      Promise.resolve(url).then(open).then(
        (opened) => {
          if (done) return close(opened);
          done = true;
          clearTimeout(timer);
          resolve({ url, opened });
        },
        (error) => {
          last = error;
          if (done) return;
          if (fatal(error) || ++failed === urls.length) {
            done = true;
            clearTimeout(timer);
            return reject(error);
          }
          if (failed === started) next();
        },
      );
      timer = setTimeout(next, stagger);
    };
    if (urls.length === 0) return reject(last);
    next();
  });
}

/**
 * Dials a stored core over the encrypted channel, all its addresses in a short stagger, with its
 * key pinned. The channel sends the hello itself, so the connection does not.
 */
export function channel(core: KnownCore, keyPair: KeyPair, client: string, stagger = STAGGER_MS, forget?: string): Dial {
  const coreKey = fromHex(core.key);
  if (!coreKey || coreKey.length !== 32) throw new Error(`the stored key of ${core.name} is not a key`);
  const mismatch = (error: unknown) => error instanceof DialError && /^the core's key is not the one pinned: ([0-9a-f]+)/.exec(error.message);
  return async (on) => {
    if (core.addresses.length === 0) throw new Error(`${core.name} has no address`);
    const open = (url: string) =>
      dial({ url, keyPair, coreKey, client, protocol: PROTOCOL, pair: false }).catch((error) => {
        const pinned = mismatch(error);
        throw pinned ? new KeyMismatch(mismatchText(core, url, pinned[1]!, forget)) : error;
      });
    const { opened } = await firstOpen(core.addresses, open, (d) => d.close(), (e) => e instanceof KeyMismatch, stagger);
    void (async () => {
      for await (const line of opened.lines) on.line(line);
      on.closed();
    })();
    return { send: (line) => opened.send(line), close: () => opened.close(), greeted: true };
  };
}

/**
 * Asks the core to forget this device on a channel just let in, and waits for its answer or the
 * channel's end, at most `ms`: an approval the person did not stand behind is not left behind.
 */
async function leave(opened: Dialled, ms = 3000) {
  opened.send(JSON.stringify({ type: "unpair", id: 1 }));
  const answered = (async () => {
    for await (const line of opened.lines) if (/"id":1[,}]/.test(line)) return;
  })();
  await Promise.race([answered, new Promise((r) => setTimeout(r, ms))]);
}

/**
 * Asks a stored core to forget this device, over a connection of its own. False when the core
 * could not be reached or refused within `ms`: forgetting it here still goes ahead.
 */
export async function unpairFrom(core: KnownCore, keyPair: KeyPair, client: string, ms = 5000): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((r) => (timer = setTimeout(() => r(false), ms)));
  const asked = (async () => {
    const c = await connectOver(channel(core, keyPair, client), client);
    try {
      await c.request({ type: "unpair" });
      return true;
    } finally {
      c.close();
    }
  })().catch(() => false);
  try {
    return await Promise.race([asked, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** How a pairing ended for the `wisp pair` command: the core to keep, or why not. */
export type Paired = { ok: true; coreKey: string; addresses: string[]; device: { id: string; name: string } } | { ok: false; reason: string };

/** Said when pairing by code lets the device in without a code it worked out. */
export const NO_CODE = "the core at that address let this device in without showing a code, so there was nothing to check. Nothing was stored. Pair with a ticket instead";
/** Said when the person says the codes did not match, or that they did not approve. */
export const DIFFERED = "nothing was stored. Something answered at that address that was not your core, or the codes differed";

/**
 * Pairs this device: with a ticket at once, else by waiting with a code the owner compares and
 * approves. `waiting` is called with the code each time the core sends one. Once let in by code, the
 * key is only good if `confirm` hears yes: anyone at the address could have answered. `addresses`
 * narrows the ticket's to those the caller may dial.
 */
export async function pair(opts: { keyPair: KeyPair; name: string; ticket?: string; address?: string; client: string; stagger?: number; addresses?: string[]; waiting?(code: string, expiresAt: number): void; confirm?(code: string): Promise<boolean> }): Promise<Paired> {
  const ticket = opts.ticket === undefined ? undefined : decodeTicket(opts.ticket.trim());
  if (opts.ticket !== undefined && !ticket) return { ok: false, reason: "this is not a wisp ticket: it should start with wisp1:" };
  const urls = opts.addresses ?? (ticket ? ticket.addresses : [wsUrl(opts.address ?? "")]);
  if (urls.length === 0) return { ok: false, reason: "the ticket names no address" };
  let won: { url: string; opened: Dialled };
  try {
    won = await firstOpen(
      urls,
      (url) => dial({ keyPair: opts.keyPair, client: opts.client, protocol: PROTOCOL, name: opts.name, url, ...(ticket ? { ticket: opts.ticket!.trim() } : {}) }).catch((error: Error) => Promise.reject(new Error(`${url}: ${error.message}`))),
      (d) => d.close(),
      () => false,
      opts.stagger,
    );
  } catch (error) {
    return { ok: false, reason: (error as Error).message };
  }
  const opened = won.opened;
  const addresses = [won.url, ...urls.filter((u) => u !== won.url)];
  for await (const line of opened.lines) {
    const m = JSON.parse(line) as { type: string; code?: string; expiresAt?: number; message?: string; device?: { id: string; name: string } };
    if (m.type === "pending") opts.waiting?.(opened.code, m.expiresAt!);
    else if (m.type === "error") {
      opened.close();
      return { ok: false, reason: m.message ?? "the core refused" };
    } else if (m.type === "welcome") {
      if (!opened.verified) {
        const doubt = !opened.code ? NO_CODE : (await opts.confirm?.(opened.code)) ? undefined : DIFFERED;
        if (doubt) await leave(opened);
        opened.close();
        if (doubt) return { ok: false, reason: doubt };
      } else opened.close();
      return { ok: true, coreKey: toHex(opened.coreKey), addresses, device: m.device ?? { id: "", name: opts.name } };
    }
  }
  return { ok: false, reason: `the core closed the connection: ${await opened.closed}` };
}
