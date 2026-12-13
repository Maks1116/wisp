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

/**
 * Which core `wisp ui` without `--core` opens. Elsewhere the local one, through its socket. On
 * Windows there is no local core: the one paired core, or a sentence saying what to do.
 */
export function uiTarget(names: string[], platform: string = process.platform): { local: true } | { core: string } | { problem: string } {
  if (platform !== "win32") return { local: true };
  if (names.length === 1) return { core: names[0]! };
  if (names.length) return { problem: `wisp runs no core on Windows. Pick a paired one: wisp ui --core NAME, one of ${names.join(", ")}` };
  return { problem: "wisp runs no core on Windows. Pair with one first: wisp pair TICKET --as NAME, then wisp ui --core NAME" };
}
