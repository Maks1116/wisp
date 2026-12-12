import { pair } from "../client/channel.ts";
import type { KnownCore } from "../client/cores.ts";
import type { KeyPair } from "../wire/noise.ts";
import { decodeTicket } from "../wire/pairing.ts";
import { keepCore } from "./identity.ts";
import type { Link } from "./link.ts";
import { codeAddress, coreNameFor, dialable, dialFailure, ticketFromHash, type Page } from "./place.ts";
import { sheetFor } from "./session.ts";
import { notice, type Sheet, type WebState } from "./state.ts";
import type { Store } from "./store.ts";

export type Deps = { state: WebState; link: Link; store: Store; keyPair: KeyPair; page: Page; changed(): void };

/** Pairs by the ticket typed, pasted or scanned, else by code. Keeps the core and attaches it. */
export async function startPairing(d: Deps, how: "ticket" | "code") {
  const { state } = d;
  const p = state.pairing;
  p.error = undefined;
  p.code = undefined;
  const name = p.name.trim() || "phone";
  let urls: string[];
  let named: string[];
  let ticket: string | undefined;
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
  state.cores = await keepCore(d.store, core);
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

/** Sends what is typed. While a turn runs the core queues it. */
export async function send(d: Deps, text: string): Promise<boolean> {
  const { state } = d;
  if (!state.open || !text.trim()) return false;
  const sent = await d.link.request({ type: "prompt", session: state.open, text });
  return sent !== undefined;
}

export async function openSheet(d: Deps, kind: Sheet["kind"], model?: string) {
  const { state } = d;
  if (!state.open) return;
  if (!state.options) {
    const got = await d.link.request({ type: "agent_options", session: state.open });
    if (!got) return;
    state.options = { models: got.models, modes: got.modes, profiles: got.profiles };
  }
  state.sheet = sheetFor(kind, state.options, state, model);
  d.changed();
}

/** A pick from a sheet. A model with efforts asks for the effort next. */
export async function picked(d: Deps, id: string) {
  const { state } = d;
  const sheet = state.sheet;
  if (!sheet || !state.open) return;
  state.sheet = undefined;
  if (sheet.kind === "model" && state.options?.models.find((m) => m.id === id)?.efforts.length) return openSheet(d, "effort", id);
  const change = sheet.kind === "model" ? { model: id } : sheet.kind === "effort" ? { model: sheet.model, effort: id } : sheet.kind === "mode" ? { mode: id } : { profile: id };
  await d.link.request({ type: "configure_agent", session: state.open, ...change });
  state.options = undefined;
  d.changed();
}

/** Renames a stored core. The key stays what identifies it, so its pinning is untouched. */
export async function renameCore(d: Deps, from: string, to: string) {
  const { state } = d;
  const name = to.trim();
  const core = state.cores.find((c) => c.name === from);
  if (!core || !name || name === from) return;
  if (state.cores.some((c) => c.name === name)) return notice(state, `there is a core named ${name}`, "warn"), d.changed();
  state.cores = await keepCore(d.store, { ...core, name });
  if (state.core === from) state.core = name;
  if ((await d.store.get<string>("last")) === from) await d.store.set("last", name);
  d.changed();
}
