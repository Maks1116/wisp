---
anchors: [src/core/catalog.ts#readCatalog, src/core/claude.ts#modelOption]
date: 2026-12-11
---
# Model badges come from Claude Code's catalog cache, read only and best effort

`<config>/cache/model-catalog/` holds `<org>-<hex>-cc.json` (the full catalog, version 2),
`-cc.badges.json` (its badges only) and `masked-ids.json` (version 1). From
`catalog.config.models[]`: `program_badge.message` becomes `badge`. `selector_badge.message` becomes
`note` unless the badge starts with it ("CVP" against "CVP: Defense Access" is dropped, "Leaves Dec
17" is kept). An id in `masked-ids.json` sets `program`. Rows match by resolved id, so `opus` gets
`claude-opus-5-5`'s badge. `<config>` is `CLAUDE_CONFIG_DIR`, else `~/.claude`, a guess that the cache
follows the config folder. With several catalogs the newest is read, also a guess.
**Why:** the owner's program models should say so in the picker, and no SDK call tells.
**Rules out:** `early_access` (set on one Mythos id of two), errors from a missing or changed
cache, and reading anything else under the config folder.
