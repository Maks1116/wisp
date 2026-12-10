---
anchors: [src/core/claude.ts#claudeDriver]
date: 2026-12-10
---
# Thinking with no text is neither streamed nor recorded

Claude Code omits thinking text by default: the block arrives with `thinking: ""`. The driver
drops empty `thinking` blocks and empty `thinking_delta`s (the block index still counts, so ids
stay aligned). **Why:** an empty event says only that the model thought, and every face would
have to filter it.
Text can be asked for, not turned on here: `Options.thinking` takes
`{ type: "adaptive" | "enabled", display: "summarized" | "omitted" }` (sdk.d.ts `ThinkingConfig`),
`Query.setMaxThinkingTokens(n, thinkingDisplay)` changes it mid-session, and the person's own
`showThinkingSummaries` setting requests summaries.
