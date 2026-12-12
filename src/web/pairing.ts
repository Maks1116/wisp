import { pair } from "../client/channel.ts";
import { fromHex } from "../wire/bytes.ts";
import { decodeTicket } from "../wire/pairing.ts";
import type { KnownCore } from "../client/cores.ts";
import type { KeyPair } from "../wire/noise.ts";
import { keepCore } from "./identity.ts";
import type { Link } from "./link.ts";
import { codeAddress, coreNameFor, dialable, dialFailure, ticketFromHash, type Page } from "./place.ts";
import { notice, type WebState } from "./state.ts";
import type { Store } from "./store.ts";

export type Deps = { state: WebState; link: Link; store: Store; keyPair: KeyPair; page: Page; changed(): void };

/** Pairs by the ticket typed, pasted or scanned, else by code. Keeps the core and attaches it. */
export async function startPairing(d: Deps, how: "ticket" | "code") {
  try {
    await pairing(d, how);
  } catch (error) {
    confirming = undefined;
    d.state.pairing.code = d.state.pairing.confirm = undefined;
    fail(d, `Pairing stopped: ${(error as Error)?.message ?? String(error)}. Nothing was stored.`);
  }
}

async function pairing(d: Deps, how: "ticket" | "code") {
  const { state } = d;
  const p = state.pairing;
  p.error = undefined;
  p.code = undefined;
  const name = p.name.trim() || "phone";
  let urls: string[];
  let named: string[];
  let ticket: string | undefined;
  let coreKey: Uint8Array | undefined;
  if (how === "ticket") {
    ticket = ticketFromHash(p.ticket ?? "") ?? p.ticket?.trim();
    const decoded = ticket ? decodeTicket(ticket) : undefined;
    if (!decoded) return fail(d, "This is not a wisp ticket: it starts with wisp1:");
    const allowed = dialable(decoded.addresses, d.page);
    if (allowed.refusal) return fail(d, allowed.refusal);
    urls = allowed.urls;
    named = decoded.addresses;
  } else {
    const at = codeAddress(p.address, d.page);
    if (!at.url) return fail(d, at.refusal!);
    urls = [at.url];
    named = urls;
    coreKey = at.key ? fromHex(at.key) : undefined;
  }
  p.busy = true;
  d.changed();
  const coreLabel = p.coreName.trim() || coreNameFor(named, []);
  const paired = await pair({
    keyPair: d.keyPair,
    name,
    client: "wisp web",
    addresses: urls,
    ...(ticket ? { ticket } : {}),
    ...(coreKey ? { coreKey } : {}),
    waiting(code, expiresAt) {
      p.code = code;
      p.expiresAt = expiresAt;
      d.changed();
    },
    confirm(code) {
      p.confirm = code;
      p.coreLabel = coreLabel;
      d.changed();
      return new Promise<boolean>((resolve) => (confirming = resolve));
    },
  });
  p.busy = false;
  p.code = p.confirm = undefined;
  if (!paired.ok) return fail(d, dialFailure(paired.reason));
  const others = state.cores.filter((c) => c.key !== paired.coreKey).map((c) => c.name);
  const wanted = p.coreName.trim();
  const core: KnownCore = { name: wanted && !others.includes(wanted) ? wanted : coreNameFor(wanted ? [`ws://${wanted}/`] : named, others), key: paired.coreKey, addresses: paired.addresses, added: Date.now() };
  try {
    state.cores = await keepCore(d.store, core, true);
  } catch (error) {
    notice(state, `paired, but not kept: ${(error as Error).message}`, "error");
    return d.changed();
  }
  p.ticket = "";
  p.coreName = "";
  state.screen = "sessions";
  notice(state, `paired as "${paired.device.name}" with ${core.name}`);
  d.link.attachCore(core.name);
  d.changed();
}

let confirming: ((yes: boolean) => void) | undefined;

/** The person's answer to "did the core show this code". */
export function confirmed(d: Deps, yes: boolean) {
  d.state.pairing.confirm = undefined;
  confirming?.(yes);
  confirming = undefined;
  d.changed();
}

function fail(d: Deps, error: string) {
  d.state.pairing.busy = false;
  d.state.pairing.error = error;
  d.changed();
}
