---
anchors: [src/core/claude.ts#ClaudeOptions, src/core/config.ts#agentDefaults]
date: 2026-12-11
---
# Skipping every permission check needs --allow-bypass on the core

Without the flag `bypassPermissions` is not in `agent_options`, `configure_agent` refuses it,
`[agent].mode` cannot name it, and a stored choice of it is not passed at start. With the flag the
driver starts Claude Code with `allowDangerouslySkipPermissions`. A real run showed why that
must happen at start: `setPermissionMode("bypassPermissions")` on a process started without it
rejected ("the session was not launched with --dangerously-skip-permissions").
`wisp say` and `wisp restart` pass the flag on to a core they start.
**Why:** one stray click in a face must not hand an agent the whole machine.
**Rules out:** a per-session switch that a client alone can turn on.
