---
anchors: [src/tui/settings.ts#resolve, src/tui/settings.ts#load, src/tui/defaults.ts#DEFAULTS]
date: 2026-12-10
---
# Settings are one TOML file over one defaults object, checked per key

`$XDG_CONFIG_HOME/wisp/config.toml` (else `~/.config/…`), parsed by `Bun.TOML`. Each key
overrides its default; a wrong type, colour or chord, or an unknown key, is listed as a problem
and that key keeps its default; an unparsable file means all defaults and one problem. The UI
shows problems in the status line and never refuses to start. `--print-defaults` prints
`DEFAULTS`, so it cannot drift (tested by parsing it back). **Why:** the look is the owner's
taste, shipped as a default other people restyle without touching view code.
