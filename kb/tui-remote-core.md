---
anchors: [src/tui/main.ts#remoteUi, src/client/channel.ts#channel, src/tui/refusal.ts#refusal, src/client/channel.ts#mismatchText]
date: 2026-12-12
---
# wisp ui --core NAME attaches over the channel, pinned, and says why when it cannot

`--core NAME` is that core alone (plain `wisp ui` shows every core, kb/tui-cores.md). Its first
dial happens before the screen is taken. The stored addresses
are dialled 250 ms apart, the first handshake with the pinned key wins and the rest are closed.
A key other than the pinned one is refused with both causes, reinstall or someone posing as
the core, and the only way on: forget it and pair again. A core that answers `pending` no longer
knows the device, so the UI closes and says it was revoked. Neither retries. A dropped channel
reconnects with backoff, and each session re-attaches after its last event seen. The bar says
`on NAME`, `NAME lost, retrying in 3s` or `NAME refused this device`. The name is a value the
link is given, one per core.
**Why:** going remote by surprise would hide where commands run. A bypass key would be pressed.
**Rules out:** trust on first use, and a prompt to accept a new key.
