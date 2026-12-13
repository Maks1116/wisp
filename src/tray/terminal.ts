const LINUX = [
  "kitty",
  "ghostty",
  "wezterm",
  "alacritty",
  "foot",
  "gnome-terminal",
  "konsole",
  "xfce4-terminal",
  "xterm",
];
const WINDOWS = ["wt.exe"];

/** How a terminal is told the command to run, by its program name. */
function withCommand(term: string, cmd: string[]): string[] {
  const name = term
    .split(/[\\/]/)
    .at(-1)!
    .replace(/\.exe$/i, "");
  if (name === "kitty" || name === "foot") return [term, ...cmd];
  if (name === "wezterm") return [term, "start", "--", ...cmd];
  if (name === "gnome-terminal") return [term, "--", ...cmd];
  if (name === "xfce4-terminal") return [term, "-x", ...cmd];
  if (name === "wt") return [term, "new-tab", ...cmd];
  return [term, "-e", ...cmd];
}

/** The program line that opens `cmd` in a terminal, or undefined when none is found. */
export function terminalCommand(
  cmd: string[],
  opts: {
    configured?: string;
    env: Record<string, string | undefined>;
    platform: string;
    which(name: string): string | undefined;
  },
): string[] | undefined {
  const chosen = opts.configured || opts.env.TERMINAL;
  if (chosen) return withCommand(opts.which(chosen) ?? chosen, cmd);
  for (const name of opts.platform === "win32" ? WINDOWS : LINUX) {
    const found = opts.which(name);
    if (found) return withCommand(found, cmd);
  }
  return opts.platform === "win32" ? ["cmd.exe", "/c", "start", "wisp", ...cmd] : undefined;
}

/** The program line that opens `url` in the default browser. */
export function browserCommand(url: string, platform: string): string[] {
  if (platform === "win32") return ["explorer.exe", url];
  if (platform === "darwin") return ["open", url];
  return ["xdg-open", url];
}

/** This program, as a command line: bun with the entry file, or the compiled wisp alone. */
export function selfCommand(execPath = process.execPath, main = Bun.main): string[] {
  return /[\\/]\$bunfs[\\/]|^B:[\\/]~BUN/.test(main) ? [execPath] : [execPath, main];
}
