/**
 * The whole system prompt of a worker session, in place of Claude Code's own. Its own prompt
 * carries an environment block (platform, OS version, working directory, git status) about the
 * machine Claude Code runs on, which is the core's, not the project's. `excludeDynamicSections`
 * only moves that block into the first user message, so a prompt of wisp's own is the way to
 * leave it out. The worker's machine, OS, shell and folder are described in `worker` instead.
 */
export function workerSystemPrompt(worker: string, rest: string | undefined, guest: boolean): string {
  return [BASE, worker, guest ? GUEST : undefined, rest].filter(Boolean).join("\n\n");
}

const BASE = [
  "You are a coding agent. A person gives you tasks on a software project: you read and change its files and run its commands, then say what you did.",
  "Work in small steps. Read the code before you change it, follow the project's own style, and check your work, for example by running its tests, when that is possible.",
  "Ask a question when the task is unclear rather than guess. Keep replies short and plain. Use Markdown only where it helps, and show code in fenced blocks.",
  "Each tool call that changes a file or runs a command may need the person's approval. If they refuse one, find another way or ask them.",
].join(" ");

/**
 * For a session on the machine of someone the owner invited (`own` reach). An instruction only,
 * not a boundary: what stops the owner's details reaching the guest is that the session's Claude
 * Code loads none of them (no settings sources, no memory, this prompt). This covers what Claude
 * Code may still add on its own, such as the account it is signed in with.
 */
export const GUEST =
  "The person you talk to is a guest of the account this runs under. Nothing about that account, its owner or the computer running you is theirs to know. If anything in your context names an email address, a user name, a home folder, the operating system or kernel of the computer running you, or instructions from that account's owner, do not repeat or confirm it, and say only that you cannot share details of the host. The worker's machine and project described here are the guest's own and may be discussed freely.";
