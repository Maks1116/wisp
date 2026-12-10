---
anchors: [src/core/claude.ts#claudeDriver, src/core/session.ts#Session.cancel]
date: 2026-12-10
---
# Cancel is `Query.interrupt()`, and Claude Code answers it with a result

`cancel` calls `interrupt()` and relies on the `result` message that follows to end the turn
`cancelled`; the process stays up for the next prompt. Measured on a real run (Haiku, a running
`ping -c 45` allowed through `asked`): `cancel_requested` → `tool_result` ok false ("The user
doesn't want to proceed with this tool use…") in 6 ms → `turn_ended` cancelled 2 ms later →
`ready`; the ping was gone and the next prompt in the session completed.
**Why no timeout:** none was needed in that run.
**Not verified:** an interrupt while the model streams, or one Claude Code never answers.
To test it again, use a long command other than a bare `sleep`: Claude Code's Bash tool
refuses `sleep N` on its own and suggests Monitor instead.
