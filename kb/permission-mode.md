---
anchors: [src/core/claude.ts#claudeDriver, src/core/claude.ts#MODES]
date: 2026-12-11
---
# The permission mode is the person's own until someone picks one in wisp

With no choice recorded, `query()` gets no `permissionMode` and no `settingSources`, so Claude
Code starts in `permissions.defaultMode` from the person's settings, else `auto` where available.
`init` and `status` messages carry the mode in effect, and the driver reports it as `agent_mode`.
A pick goes through `Query.setPermissionMode`, whose answer names the mode now in effect (record
that, not the request), and is passed as `Options.permissionMode` at every later start.
**Why:** wisp is a face for the person's Claude Code, not a policy of its own. `canUseTool` is
set, so whatever would prompt reaches wisp as `asked`, in every mode.
**Rules out:** forcing `default` on sessions where nobody chose.
