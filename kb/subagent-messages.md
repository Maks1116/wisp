---
anchors: [src/core/claude.ts#claudeDriver, src/core/claude-subagents.ts#ClaudeSubagents.of, src/client/transcript.ts#Transcript]
date: 2026-12-12
---
# A subagent's messages carry the Agent call and the subagent they belong to

Every `message`, `thinking`, `tool_call`, `tool_result`, `asked` and `delta` from inside a
subagent gets `subagent: <task id>`. Text, thinking and tool calls also keep `parent: <Agent call>`.
The id comes from the message's `agent_id`. Older Claude Code sends only `parent_tool_use_id`, and
the id is then found from that call. A question finds it from `canUseTool`'s `agentID`, else
from the call it asks about. `forwardSubagentText` is on, so a subagent's own text and thinking
arrive. Before, only its tool calls did, and a real run showed just its final answer. Whether
its text also streams as deltas is unverified: either way it arrives whole as `message`.
**Why:** mixed into the main text, a subagent's words read as the agent's answer.
**Rules out:** dropping subagent output, and guessing the subagent from timing.
