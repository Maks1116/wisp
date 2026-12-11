---
anchors: [src/core/claude.ts#claudeDriver, src/core/session.ts#Session.fromDriver]
date: 2026-12-11
---
# A turn Claude Code starts on its own is a prompt by the agent

Seen on a real run: an Agent call ran in the background (`task_started` with
`is_backgrounded: true`), its tool result came back at once ("Async agent launched"), the turn
ended, and when the task finished Claude Code sent `init` and a whole new turn with no prompt
from wisp. The driver takes an `init` outside a turn as that, and emits `woke` with the finished
tasks (`Background task completed: <description>`). The session records it as a `prompt` by the
agent, so the turn folds like any other, and a person's prompt meanwhile gets `turn_running`. Before this, that turn's messages were recorded with no open turn and the
transcript dropped them.
**Why:** the answer the person waited for arrives in exactly that turn.
**Rules out:** a separate event type for agent turns (faces already fold turns from `prompt`).
