---
anchors: [src/core/claude-worker.ts#PLAN_INSTRUCTIONS, src/core/claude-worker.ts#workerDecision]
date: 2026-12-13
---
# Plan mode in a worker session puts the plan in the reply

`ExitPlanModeInput` in sdk-tools.d.ts no longer takes the plan: Claude Code reads it from a plan
file under `~/.claude/plans/`, written with Write, which a worker session does not have. So
`planModeInstructions` tells the model to write the whole plan in its reply, then call
ExitPlanMode, which stays on with EnterPlanMode and is asked of the person as in any session.
In plan mode `workerDecision` lets read, glob and grep go ahead and refuses write, edit and run.
Only a real run shows whether ExitPlanMode asks with an empty plan or refuses for want of a file.
**Why:** a local Write kept only for plan files is still a local file tool.
**Rules out:** writing Claude Code's plan file from the core.
