---
anchors: [src/core/claude.ts#claudeDriver]
date: 2026-12-11
---
# Context use comes from the last request, the rest from Claude Code's own count

After each turn the driver records `agent_context`. `usedTokens` is input + cache read + cache
write of the last main-thread `message_start`, and `windowTokens` is `result.modelUsage[<that
model>].contextWindow`. Then it asks `getContextUsage({ detail: "summary" })`, which answers
locally in a few ms with no request to the API. That gives `compactAt` (`autoCompactThreshold`
when `isAutoCompactEnabled`), and `totalTokens` as the size when no request measured it, as after
`/compact` (seen: 21763 there). The agent turns `ready` after that answer, or 2 s at most.
**Why:** the threshold is only known to Claude Code. Seen on one session: 967000 before a turn and
in a resumed process, 367000 after a turn with a subagent in another. wisp shows what it says.
**Rules out:** computing the threshold from the window, or reading the settings files.
