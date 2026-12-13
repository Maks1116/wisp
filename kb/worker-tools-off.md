---
anchors: [src/core/claude-worker.ts#workerOptions, src/core/claude-worker.ts#KEEP, src/core/claude-worker.ts#OFF, src/core/claude-worker.ts#guard]
date: 2026-12-13
---
# A worker session's agent has no tool of this machine

`workerOptions` starts Claude Code with `tools: KEEP`, the built-ins that touch no file and run
nothing here: Agent, AskUserQuestion, the two plan mode switches, the to-do list tools, and
SendMessage with SubagentHandback, which carry text between the agent and its subagents. `OFF`
names every other built-in in the SDK's `BUILTIN_TOOL_NAMES` again in `disallowedTools`, and
`guard`, a PreToolUse hook, refuses any tool outside the wisp tools and `KEEP` in every mode,
bypass included, for subagents too. The wisp tools come from an in-process MCP server with
`strictMcpConfig`. Claude Code's own cwd is an empty `scratch/<session>` folder under the data
folder, and the appended prompt says where the project is, before the subagent sentence.
**Why:** a hook cannot stand in for a built-in: PostToolUse can rewrite a result
(`updatedToolOutput`), but the built-in has run here by then.
**Rules out:** keeping built-ins and redirecting them with hooks.
