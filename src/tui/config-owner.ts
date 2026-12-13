import type { ConfigEdit } from "../config-edit.ts";
import type { Effect } from "./types.ts";

/** `[agent]`, `[remote]` and `[profiles.<name>]` are the core's, the rest of the file is the UI's. */
export const coreOwns = (table: string) => table === "agent" || table === "remote" || table.startsWith("profiles.");

/**
 * The effects that write `edits`: the UI's own tables straight to the file, the core's always
 * through `set_config`, local or not, so the core checks and reloads them itself.
 */
export function configWrites(edits: ConfigEdit[]): Effect[] {
  const mine = edits.filter((e) => !coreOwns(e.table));
  const core = edits.filter((e) => coreOwns(e.table));
  return [
    ...(mine.length ? [{ kind: "writeConfig" as const, edits: mine }] : []),
    ...(core.length ? [{ kind: "setConfig" as const, edits: core }] : []),
  ];
}
