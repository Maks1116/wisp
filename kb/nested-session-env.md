---
anchors: [src/core/claude.ts#NESTED, src/core/claude.ts#claudeDriver]
date: 2026-12-10
---
# A core started inside Claude Code strips CLAUDECODE and CLAUDE_CODE_ENTRYPOINT

Claude Code exports `CLAUDECODE=1`, `CLAUDE_CODE_ENTRYPOINT` and session variables
(`CLAUDE_CODE_SESSION_ID`, `CLAUDE_CODE_CHILD_SESSION`, `CLAUDE_CODE_MESSAGING_*`, …) to what it
runs. sdk.d.ts documents none of them. In `sdk.mjs` the SDK sets `CLAUDE_CODE_ENTRYPOINT=sdk-ts`
only when it is unset, so an inherited value would make the child take itself for the parent's
kind of session; `CLAUDECODE` is how Claude Code recognizes a nested launch. The driver removes
these two (`NESTED`) and keeps everything else, user configuration such as
`CLAUDE_CONFIG_DIR` and `CLAUDE_CODE_USE_BEDROCK` included.
**Not known:** what the other session variables do in the child; its code is not readable in the
binary, so they are passed on rather than stripped on a guess.
