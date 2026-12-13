/** The signals that end the UI. On Windows ctrl+break is SIGBREAK and closing the window is SIGHUP. */
export function endSignals(platform: string = process.platform): Record<string, number> {
  if (platform === "win32") return { SIGINT: 2, SIGBREAK: 21, SIGHUP: 1 };
  return { SIGTERM: 15, SIGHUP: 1, SIGINT: 2, SIGQUIT: 3 };
}

/** Whether ctrl+z can hand the terminal to the shell. A Windows console has no job control. */
export const canSuspend = (platform: string = process.platform) => platform !== "win32";

/** Whether Claude can run on this machine: everywhere but Windows, for now. */
export const claudeHere = (platform: string = process.platform) => platform !== "win32";

/** What `wisp ui` without `--core` opens. `fresh` is bare `wisp` on a machine that never ran a core. */
export function uiTarget(
  names: string[],
  platform: string = process.platform,
  fresh = false,
): { local: true } | { core: string; others: string[] } | { firstRun: true; local: boolean } {
  const local = claudeHere(platform);
  if (local && !(fresh && !names.length)) return { local: true };
  if (!local && names.length) return { core: names[0]!, others: names.slice(1) };
  return { firstRun: true, local };
}
