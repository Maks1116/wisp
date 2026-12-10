---
anchors: [src/core/claude.ts#claudeDriver]
date: 2026-12-10
---
# Context use comes from the last request, the window from `modelUsage`

After each completed turn the driver records `agent_context`: `usedTokens` is input + cache
read + cache write of the last main-thread `message_start` (the prompt as last sent), and
`windowTokens` is `result.modelUsage[<that message's model>].contextWindow` (sdk.d.ts
`ModelUsage`). Checked on a real Haiku turn: 2 + 20742 = 20744, exactly `getContextUsage()`'s
`totalTokens`, and `contextWindow` 1000000 equal to its `rawMaxTokens`. If the model has no
`modelUsage` entry, nothing is recorded rather than a guessed window.
**Rules out:** calling `Query.getContextUsage()` each turn (an extra round trip for the same
numbers). Compaction (`compact_boundary`) needs nothing: the next request's size shows it.
