---
anchors: [src/units.ts#Units, src/units.ts#spawnIn, src/client/connection.ts#connectOrStart, src/core/claude.ts#claudeDriver]
date: 2026-12-17
---
# The core and each session's agent in systemd units of their own

On Linux with a user manager, a core started in the background runs in the scope `wisp-core`
(`wisp-core-<pid>` when that name is taken) with `ManagedOOMPreference=avoid`. A scope and not a
service, so the core keeps its starter's environment and its stderr still goes to core.log.
`wisp core` in the foreground stays where it is. Each Claude Code process starts through the SDK's
`spawnClaudeCodeProcess` in a new scope inside `wisp-session-<id>.slice`. A new scope each start,
since a dev server left by the last process may still hold the old one. A process the memory killer
ended reads "stopped: out of memory" and resumes at the next prompt. When the driver stops for good
(session deleted, core stopping) the slice is stopped, never at a turn's end. Without a manager,
or with WISP_SYSTEMD=off, nothing changes. WISP_UNIT_PREFIX renames the units for a test.
**Why:** systemd-oomd killed the terminal's whole cgroup, the core and every session with it.
**Rules out:** a transient service for the core, and walking process trees to find leftovers.
