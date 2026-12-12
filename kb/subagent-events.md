---
anchors: [src/core/claude-subagents.ts#ClaudeSubagents, src/protocol.ts#SubagentId, src/core/session.ts#Session, src/core/session-agent.ts#trackAgent]
date: 2026-12-12
---
# Subagents start and end in the session's log, so a client can rebuild the tree

A `task_started` of type `local_agent` becomes `subagent_started`. It carries the task id, the
Agent call, the parent subagent when nested, the description (200 code points at most), the agent
type and whether it runs in the background. `skip_transcript` tasks, shells and monitors are not
subagents. Its `task_notification` becomes `subagent_ended` with the outcome, the summary (2000
at most), usage and the model its replies came from. `task_progress` only updates the usage kept
for the end. Each subagent ends once: if the turn ends first, a foreground one ends as stopped
when the turn was cancelled, else as its call's result says, else as lost. If the process ends or
the core stops, the session ends every open one as lost, by the core. All else is by the agent.
**Why:** one append-only log per session, and no subagent shown running forever.
**Rules out:** a log per subagent, progress events in the log, and a push when one ends.
