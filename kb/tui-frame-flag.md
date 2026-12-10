---
anchors: [src/tui/main.ts#uiFlags]
date: 2026-12-10
---
# `wisp ui --frame WxH` prints one frame as text

It connects (never starts a core), attaches from 0, and renders once after the attach reply,
which the core sends after the stored events. `--ansi` keeps colours, `--session` picks one.
**Why:** the only way to look at the real UI without a terminal, for scripts and agents.
Without a terminal, bare `wisp` still prints usage (`src/main.ts#ui`'s caller).
