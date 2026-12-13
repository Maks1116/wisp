---
anchors: [src/core/claude-worker.ts#workerOptions, src/core/worker-prompt.ts#workerSystemPrompt, src/core/worker-prompt.ts#GUEST, src/core/session.ts#scratchFolder]
date: 2026-12-13
---
# A guest's worker session learns nothing of the owner from the model's context

Every worker session gets a prompt of wisp's own (`systemPrompt` custom), since Claude Code's
carries a block about the core's machine and `excludeDynamicSections` only moves it into the first
message. Memory is off (`autoMemoryEnabled: false`) and the cwd is `$TMPDIR/wisp-<session>`. When
the worker's device is `own`, `settingSources: []` loads no CLAUDE.md, rules, skills, hooks,
plugins or MCP servers, and subagents get `omitClaudeMd`. Otherwise only user settings load. The
session records `reach: "own"` at creation and stays strict if the device later widens. No option
in Claude Code 2.1.346 stops it naming the signed-in account, so `GUEST` asks the model to keep
the host to itself. That is an instruction, not a boundary.
**Why:** a guest asked what the model knew and got the owner's email, distro, home and CLAUDE.md.
**Rules out:** the `claude_code` preset for worker sessions, and `--bare`, which drops OAuth.
