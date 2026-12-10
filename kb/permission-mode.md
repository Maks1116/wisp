---
anchors: [src/core/claude.ts#claudeDriver]
date: 2026-12-10
---
# The permission mode and settings are the person's own

`query()` gets no `permissionMode` and no `settingSources`. Per sdk.d.ts: without
`settingSources` all of user, project and local settings load (as the CLI does). Without
`permissionMode` Claude Code starts in `permissions.defaultMode` from those settings, else
`auto` where available (`default` elsewhere). `canUseTool` is set, so whatever would prompt
reaches wisp as `asked`. **Why:** wisp is a face for the person's Claude Code, not a policy of
its own. Under `auto` the classifier decides most calls and only undecided ones are asked.
**Rules out:** forcing `default` (would ignore the person's choice).
