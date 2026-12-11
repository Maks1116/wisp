---
anchors: [src/core/claude.ts#claudeDriver, src/client/transcript.ts#Transcript]
date: 2026-12-11
---
# A subagent's messages carry the Agent call they belong to

Since the first driver, every `message`, `thinking` and `tool_call` from an assistant message with
`parent_tool_use_id` gets `parent: <call>`, and the transcript puts it in that tool's `children`,
never in the main text. Seen on a real run: the subagent's answer arrived as an assistant message
with `parent_tool_use_id` set to the Agent call, and no stream deltas came for it (all 24 deltas
had no parent), so its text appears whole. That subagent ran in the background. One in the
foreground is unverified. A backgrounded subagent can answer after its turn
ended, so the transcript places a late event with a known parent under that tool, in its old turn.
**Why:** mixed into the main text, a subagent's words read as the agent's answer.
**Rules out:** dropping subagent output, or nesting it deeper than one tool for now.
