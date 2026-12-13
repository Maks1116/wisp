import { existsSync } from "node:fs";
import { knownCores } from "../client/cores.ts";
import { clientFolder } from "../client/identity.ts";

/**
 * What bare `wisp` says on a machine that has never run a core nor paired with one, instead of
 * starting one unasked or printing the usage. Undefined when there is either.
 */
export function firstRun(hasCore: boolean, cores: number, platform: string = process.platform): string[] | undefined {
  if (hasCore || cores) return undefined;
  return [
    "wisp runs coding agents, here or for someone else.",
    "If someone sent you a ticket to lend them a folder: in that folder run wisp join <ticket>",
    ...(platform === "win32" ? [] : ["To use Claude on this machine: wisp ui"]),
    "wisp help lists everything.",
  ];
}

/** Prints the first-run lines when they apply: no core data or socket here, and no paired core. */
export function saidFirstRun(data: string, socket: string): boolean {
  const lines = firstRun(existsSync(data) || existsSync(socket), knownCores(clientFolder()).length);
  if (lines) process.stdout.write(lines.join("\n") + "\n");
  return !!lines;
}
