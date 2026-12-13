---
anchors: [src/core/claude-worker.ts#workerDecision, src/core/claude-worker.ts#shownTool]
date: 2026-12-13
---
# Worker tools are asked like the built-ins and read like them

MCP tools reach `canUseTool` as the built-ins do. `workerDecision` lets read, glob and grep go
ahead without asking, as Read, Glob and Grep do. Write and edit go ahead in `acceptEdits`, run is
asked in every mode but bypass, and plan mode refuses all three. The rest is the usual ask, with
the same choices. A worker session's tool calls and asks carry the built-in's name and title,
`mcp__wisp__run` as `Bash: <command>`, so clients show them unchanged. Any tool outside the wisp
tools and the kept built-ins is refused.
**Why:** the person approves edits and commands on the worker as they do here.
**Rules out:** client code that knows of workers to show their calls.
