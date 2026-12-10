---
anchors: [src/core/claude.ts#claudeDriver, src/core/session.ts#Session.options]
date: 2026-12-11
---
# Listing models and commands costs about 100 ms and no model turn

`agent_options` asks `Query.supportedModels()` of the running process. Without one the driver
starts Claude Code with an empty prompt stream only to ask, then closes it. Measured: the answer
came in about 100 ms and Claude Code wrote no transcript. The driver keeps the list. The
16 models came with `value`, `displayName`, `description` and `supportedEffortLevels`, the five
aliases first (`default`, `opus`, `fable`, `sonnet`, `haiku`) and older ids after, marked by an
undocumented `overflow`. The init message names only the model in use, not the choices.
Commands come from `supportedCommands()` in the same probe (77 on that run, with descriptions and
some `argumentHint`). The init message's `slash_commands` has names only. Modes come from a fixed
list, since the SDK has no call that lists them.
**Why:** a picker must open before the first prompt, and a prompt only to learn the list costs a turn.
**Rules out:** listing from `initializationResult` of a probe (same cost, more to parse).
