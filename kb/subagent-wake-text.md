---
anchors: [src/core/claude.ts#claudeDriver]
date: 2026-12-12
---
# A wake names only background work that finished

Claude Code sends `task_notification` for every task. The driver used to add each to the text of
the next turn Claude Code starts on its own, so a foreground subagent's end, already answered
through its call, showed up turns later as "Background task completed". Now only tasks that are
not subagents and subagents that ran in the background are added, and at most 20 are kept.
**Why:** a wake says why the agent started on its own, not what it already reported.
**Rules out:** an unbounded list of finished tasks held for a wake that may never come.
