import { homedir } from "node:os";
import { join } from "node:path";
import type { CoreInfo } from "../protocol.ts";
import { signInCommand } from "./views/settings-account.ts";

/** What a Claude Code session sets for its children, kept from Claude Code run from here. The core's list: kb nested-session-env. */
const NESTED = [
  "AI_AGENT",
  "CLAUDECODE",
  "CLAUDE_CODE_CHILD_NOTES_DIR",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_EXECPATH",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "CLAUDE_CODE_SESSION_ATTENDED",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS",
  "CLAUDE_EFFORT",
  "CLAUDE_PID",
];

/** This environment for Claude Code on a profile: the parent session's variables out, the folder in. */
export function launchEnv(env: Record<string, string | undefined>, dir: string | undefined, home = homedir()): Record<string, string | undefined> {
  const out = { ...env };
  for (const name of NESTED) delete out[name];
  delete out.CLAUDE_CONFIG_DIR;
  if (dir) out.CLAUDE_CONFIG_DIR = dir === "~" || dir.startsWith("~/") ? join(home, dir.slice(1)) : dir;
  return out;
}

/**
 * Whether Claude Code can be run here for the owner to sign in: it is on the path and this UI reads
 * the config file the core read, so it is the core's machine. Otherwise the command to run by hand.
 */
export function signInPlan(info: CoreInfo | undefined, configPath: string, which: (name: string) => string | null, dir?: string): { run: string } | { byHand: string } {
  const command = `${signInCommand(dir)}, then /login in it`;
  const claude = which("claude");
  if (!claude || !info?.config || info.config !== configPath) return { byHand: command };
  return { run: claude };
}
