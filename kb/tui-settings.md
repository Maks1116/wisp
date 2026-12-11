---
anchors: [src/tui/settings.ts#resolve, src/tui/state.ts#configProblems, src/tui/defaults.ts#DEFAULTS]
date: 2026-12-11
---
# Settings are one TOML file over one defaults object, checked per key

`$XDG_CONFIG_HOME/wisp/config.toml` (else `~/.config/…`), parsed by `Bun.TOML`. Each key
overrides its default. A wrong type, colour or chord, or an unknown key, is listed as a problem
and that key keeps its default. `[agent]` and `[profiles]` are the core's and pass unchecked.
Problems are a 6 s notice that counts them and points at `/settings`, which lists each one in
warn. `--print-defaults` prints `DEFAULTS`, so it cannot drift. **Why:** the look is the
owner's taste, shipped as a default other people restyle without touching view code. A long
problem list in the bar crowded out everything else. **Rules out:** refusing to start on a bad file.
