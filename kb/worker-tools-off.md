---
anchors: [src/core/claude-worker.ts#workerOptions, src/core/claude-worker.ts#OFF, src/core/claude.ts#claudeDriver]
date: 2026-12-13
---
# A worker session's agent has no tool of this machine

`workerOptions` starts Claude Code with `tools: []`, which the SDK documents as "disable all
built-in tools", Agent among them, so subagents are off too. `OFF` names the file, shell, web and
subagent built-ins again in `disallowedTools`, which the SDK says also blocks calls the harness
makes without a name lookup. `toolAliases` sends a stray `Read` or `Bash` to the wisp tool of that
name. The six wisp tools come from an in-process MCP server with `strictMcpConfig`, so no MCP
server from the owner's config joins. Claude Code's own cwd is an empty `scratch/<session>` folder
under the data folder, never the home. The appended prompt says where the project is and comes
before the subagent sentence.
**Why:** a hook cannot stand in for a built-in. PreToolUse can deny or change the input and
PostToolUse can rewrite the output (`updatedToolOutput`), but the built-in has run here by then.
**Rules out:** keeping built-ins and redirecting them with hooks.
