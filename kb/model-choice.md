---
anchors: [src/core/claude.ts#claudeDriver]
date: 2026-12-10
---
# wisp has no model option

The driver passes no `Options.model`, so Claude Code picks from the person's settings or
`ANTHROPIC_MODEL`, which it reads from the environment the core passes on. The one real turn ran
on Haiku (`claude-haiku-5-5` in Claude Code's own transcript) by starting the core with
`ANTHROPIC_MODEL=haiku`, with no wisp code involved.
**Why:** choosing a model per session is a later step; until then the person's own default holds.
