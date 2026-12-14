---
anchors: [src/web/complete.ts#WEB_COMMANDS, src/web/commands.ts#runCommand, src/web/prompting.ts#startPrompt, src/web/keys.ts#PAGE_ACTIONS, src/tui/slash.ts#WISP_COMMANDS]
date: 2026-12-14
---
# A slash in the prompt lists the terminal's commands, and `@` lists files

A bare `/word` lists wisp's commands from the terminal's own list, then the agent's, filtered as
typed. Arrows move, enter or tab picks, escape closes until the text changes. A wisp command
runs, an agent's goes into the prompt. An `@` word asks the core for files. Left out: `/invite`
(made on the computer that runs the agent), `/settings` (its config file), `/folder` (a browser
lends no folder), `/quit` and `/exit`. Keys are the terminal's where a browser lets them through:
enter sends with a keyboard, y, a and n answer in an empty prompt, alt+up and alt+down step sessions.
**Why:** a friend who knows `/model` in the terminal types it on the page.
**Rules out:** a command list of the page's own, and bindings the terminal does not have.
