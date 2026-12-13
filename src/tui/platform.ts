/** What the terminal client does differently on Windows, the platform passed in so tests can say which. */

/**
 * The signals that end the UI. Windows has no SIGQUIT or SIGTERM from a console: ctrl+break is
 * SIGBREAK, and closing the window is SIGHUP.
 */
export function endSignals(platform: string = process.platform): Record<string, number> {
  return platform === "win32" ? { SIGINT: 2, SIGBREAK: 21, SIGHUP: 1 } : { SIGTERM: 15, SIGHUP: 1, SIGINT: 2, SIGQUIT: 3 };
}

/** Whether ctrl+z can hand the terminal to the shell. A Windows console has no job control. */
export const canSuspend = (platform: string = process.platform) => platform !== "win32";

/** Whether Claude can run on this machine: everywhere but Windows, for now. */
export const claudeHere = (platform: string = process.platform) => platform !== "win32";

/**
 * What `wisp ui` without `--core` opens. Where a core may run, the local one, unless `fresh` (bare
 * `wisp` on a machine that never ran one) and nothing is paired: then the first-run screen, which
 * offers to start one. On Windows no core runs: the paired cores, the first shown, or that screen.
 */
export function uiTarget(names: string[], platform: string = process.platform, fresh = false): { local: true } | { core: string; others: string[] } | { firstRun: true; local: boolean } {
  const local = claudeHere(platform);
  if (local && !(fresh && !names.length)) return { local: true };
  if (!local && names.length) return { core: names[0]!, others: names.slice(1) };
  return { firstRun: true, local };
}
