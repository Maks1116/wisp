---
anchors: [src/core/claude.ts#claudeDriver]
date: 2026-12-11
---
# Leaving plan mode arrives as an ExitPlanMode question

Seen on a real run started in `plan` on Haiku: Claude Code ran the planning on Sonnet (the
transcript and `modelUsage` show `claude-sonnet-5-5`), wrote the plan to `~/.claude/plans/`, then
called `ExitPlanMode` with `{ plan, planFilePath }`. That reached `canUseTool` like any tool, with
no `title` and no `suggestions`, so wisp asks Allow, Always allow or Reject with the title
`ExitPlanMode`. Allowing it switched the mode to `default` (a `status` message, so `agent_mode`
by the agent) and the same turn went on to carry out the plan. A face should show `input.plan`
as Markdown under that question.
**Why:** recorded so the face work starts from what Claude Code really sends.
