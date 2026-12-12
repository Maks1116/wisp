import { MAX_CONFIG_EDITS, type ConfigEdit } from "../protocol.ts";
import { limitsEveryProblem, REMOTE_KEYS, remoteProblem } from "./config.ts";
import { DEFAULT_PROFILE } from "./profiles.ts";

/** What a `set_config` may change, by whom: a client elsewhere may set `[agent]` and profile labels only. */
export type EditRights = { local: boolean; allowBypass: boolean; profiles: string[] };

const AGENT_NAMES = new Set(["model", "effort", "mode", "profile"]);

/**
 * Why the core will not write `edit`, or undefined when it will. Paths and the remote listener are
 * the core machine's business, so only a local client may set them.
 */
export function editProblem(edit: ConfigEdit, rights: EditRights): { code: "bad_request" | "local_only"; message: string } | undefined {
  const bad = (message: string) => ({ code: "bad_request" as const, message });
  const local = (message: string) => (rights.local ? undefined : { code: "local_only" as const, message });
  if (typeof edit !== "object" || edit === null || typeof edit.table !== "string") return bad("set_config needs an edit with a table");
  const value = "value" in edit ? edit.value : undefined;
  const unset = "unset" in edit && edit.unset === true;
  if ("drop" in edit) {
    const name = profileName(edit.table);
    if (name === undefined) return bad("only a [profiles.<name>] table can be removed");
    if (name === DEFAULT_PROFILE) return bad("the default profile is built in and cannot be removed");
    return local("only a client on the core's machine may remove a profile");
  }
  if (typeof edit.key !== "string" || !edit.key) return bad("set_config needs a key");
  if (!unset && !("value" in edit)) return bad("set_config needs a value, unset or drop");
  if (edit.table === "agent") {
    if (unset) return AGENT_NAMES.has(edit.key) || edit.key === "switchOnLimit" || edit.key === "switchOrder" || edit.key === "subagentSummaries" || edit.key === "limitsEvery" ? undefined : bad(`unknown key agent.${edit.key}`);
    if (AGENT_NAMES.has(edit.key)) {
      if (typeof value !== "string" || !value) return bad(`agent.${edit.key} should be a name`);
      if (edit.key === "mode" && value === "bypassPermissions" && !rights.allowBypass) return bad("agent.mode bypassPermissions needs --allow-bypass");
      if (edit.key === "profile" && !rights.profiles.includes(value)) return bad(`no profile ${value}`);
      return undefined;
    }
    if (edit.key === "subagentSummaries") return typeof value === "boolean" ? undefined : bad("agent.subagentSummaries should be true or false");
    if (edit.key === "limitsEvery") {
      const problem = limitsEveryProblem(value);
      return problem ? bad(problem) : undefined;
    }
    if (edit.key === "switchOnLimit") return typeof value === "boolean" ? undefined : bad("agent.switchOnLimit should be true or false");
    if (edit.key === "switchOrder")
      return Array.isArray(value) && value.every((id) => rights.profiles.includes(id)) ? undefined : bad("agent.switchOrder should list profile names");
    return bad(`unknown key agent.${edit.key}`);
  }
  if (edit.table === "remote") {
    const problem = unset ? (REMOTE_KEYS.includes(edit.key) ? undefined : `unknown key remote.${edit.key}`) : remoteProblem(edit.key, value);
    return problem ? bad(problem) : local("only a client on the core's machine may change [remote]");
  }
  const name = profileName(edit.table);
  if (name === undefined) return bad("the core writes only [agent], [remote] and [profiles.<name>]");
  if (edit.key === "label") return unset || (typeof value === "string" && value) ? undefined : bad(`profiles.${name}.label should be text`);
  if (edit.key !== "dir") return bad(`unknown key profiles.${name}.${edit.key}`);
  if (name === DEFAULT_PROFILE) return bad("profiles.default takes only a label: its folder is Claude Code's own");
  if (unset) return bad(`profiles.${name} needs dir: remove the profile instead`);
  if (typeof value !== "string" || !value) return bad(`profiles.${name}.dir should be a path`);
  return local("only a client on the core's machine may set a profile's folder");
}

/**
 * Why the core will not write `edits` as one change, or undefined when it will. The first problem
 * refuses the whole list. A profile added earlier in the list may be named later in it.
 */
export function editsProblem(edits: unknown, rights: EditRights): ReturnType<typeof editProblem> {
  if (!Array.isArray(edits) || edits.length === 0) return { code: "bad_request", message: "set_config needs a list of edits" };
  if (edits.length > MAX_CONFIG_EDITS) return { code: "bad_request", message: `set_config takes at most ${MAX_CONFIG_EDITS} edits` };
  const profiles = new Set(rights.profiles);
  for (const edit of edits as ConfigEdit[]) {
    const problem = editProblem(edit, { ...rights, profiles: [...profiles] });
    if (problem) return problem;
    const name = profileName(edit.table);
    if (name !== undefined && "drop" in edit) profiles.delete(name);
    else if (name !== undefined && "value" in edit && edit.key === "dir") profiles.add(name);
  }
  return undefined;
}

function profileName(table: string): string | undefined {
  const m = /^profiles\.([A-Za-z0-9_-]+)$/.exec(table);
  return m?.[1];
}
