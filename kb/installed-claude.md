---
anchors: [src/core/claude.ts#claudeDriver]
date: 2026-12-10
---
# The driver runs the installed `claude`, not the SDK's bundled one

The SDK ships its own native Claude Code (optional dependency
`@anthropic-ai/claude-agent-sdk-linux-x64`, version pinned in the package's `manifest.json`) and
uses it unless `Options.pathToClaudeCodeExecutable` is set. The driver sets it to
`Bun.which("claude")` and falls back to the bundled one only when none is on PATH.
**Why:** the person's own updates apply. Checked by running a turn: the child process was
`~/.local/bin/claude --output-format stream-json --input-format stream-json
--permission-prompt-tool=stdio --include-partial-messages`. Sign-in lives in `~/.claude` and
would be shared either way.
