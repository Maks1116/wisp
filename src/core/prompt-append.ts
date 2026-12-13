import { existsSync, readFileSync } from "node:fs";

/** Addressed to the agent, which writes each subagent's prompt (kb/prompt-append.md). */
export const SUBAGENT_SUMMARIES =
  "When you start a subagent, ask it in its prompt to open its final report with one plain sentence that says what it found or did, with no heading or formatting before it, and to give the details after that sentence. The person watching sees only the start of each report until they expand it.";

/** The text to append for a new conversation, read from the config file each time one starts. */
export function promptAppend(configPath: string | undefined): string | undefined {
  try {
    if (configPath && existsSync(configPath)) {
      const config = Bun.TOML.parse(readFileSync(configPath, "utf8")) as { agent?: { subagentSummaries?: unknown } };
      if (config.agent?.subagentSummaries === false) return undefined;
    }
  } catch {
    // Half written or broken: the default stands.
  }
  return SUBAGENT_SUMMARIES;
}
