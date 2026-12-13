import type { KnownCore } from "../client/cores.ts";
import type { ImageInput } from "../protocol.ts";
import { keepCore } from "./identity.ts";
import type { Deps } from "./pairing.ts";
import { sheetFor, subagentSheet } from "./sheets.ts";
import { notice, type Sheet } from "./state.ts";

export type { Deps } from "./pairing.ts";
export { confirmed, startPairing } from "./pairing.ts";

/** Sends what is typed. While a turn runs the core queues it. */
export async function send(d: Deps, text: string, images: ImageInput[] = []): Promise<boolean> {
  const { state } = d;
  if (!state.open || (!text.trim() && !images.length)) return false;
  const sent = await d.link.request({ type: "prompt", session: state.open, text, ...(images.length ? { images } : {}) });
  return sent !== undefined;
}

export async function openSheet(d: Deps, kind: Sheet["kind"], model?: string) {
  const { state } = d;
  const { open, core } = state;
  if (!open) return;
  if (kind === "subagents") return void ((state.sheet = subagentSheet(state)), d.changed());
  let options = state.options;
  if (!options) {
    const got = await d.link.request({ type: "agent_options", session: open });
    if (!got || state.open !== open || state.core !== core) return;
    options = state.options = { models: got.models, modes: got.modes, profiles: got.profiles };
  }
  state.sheet = sheetFor(kind, options, state, model);
  d.changed();
}

/** A pick from a sheet. A model with efforts asks for the effort next. */
export async function picked(d: Deps, id: string) {
  const { state } = d;
  const { sheet, open, core, options } = state;
  if (!sheet || !open) return;
  state.sheet = undefined;
  if (sheet.kind === "model" && options?.models.find((m) => m.id === id)?.efforts.length) return openSheet(d, "effort", id);
  const change = sheet.kind === "model" ? { model: id } : sheet.kind === "effort" ? { model: sheet.model, effort: id } : sheet.kind === "mode" ? { mode: id } : { profile: id };
  await d.link.request({ type: "configure_agent", session: open, ...change }, core);
  if (state.open === open && state.core === core) state.options = undefined;
  d.changed();
}

/** Renames a stored core. The key stays what identifies it, so its pinning is untouched. */
export async function renameCore(d: Deps, from: string, to: string) {
  const { state } = d;
  const name = to.trim();
  const core = state.cores.find((c) => c.name === from);
  if (!core || !name || name === from) return;
  if (state.cores.some((c) => c.name === name)) return notice(state, `there is a computer named ${name}`, "warn"), d.changed();
  const shown = state.core === from;
  state.cores = await keepCore(d.store, { ...core, name }, true);
  d.link.detachCore(from);
  if (shown) d.link.attachCore(name);
  else d.link.connectAll();
  if ((await d.store.get<string>("last")) === from) await d.store.set("last", name);
  d.changed();
}
