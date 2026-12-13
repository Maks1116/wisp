---
anchors: [src/tui/main.ts#remoteUi, src/client/channel.ts#channel, src/tui/refusal.ts#refusal, src/client/channel.ts#mismatchText]
date: 2026-12-12
---
# wisp ui --core NAME attaches over the channel, pinned, and says why when it cannot

`--core NAME` is that core alone (plain `wisp ui` shows every core, kb/tui-cores.md). Its first
dial happens before the screen is taken. The stored addresses
are dialled 250 ms apart, the first handshake with the pinned key wins and the rest are closed.
A key other than the pinned one is refused with both causes, reinstall or someone posing as
the core. A core that no longer knows the device opens the client all the same, in the removed
state of kb/tui-pairings.md, where it can be forgotten. Both are dialled again only slowly. A dropped channel
reconnects with backoff, and each session re-attaches after its last event seen. The bar says
`on NAME`, `NAME lost, retrying in 3s`, `NAME removed this device` or `NAME refused this device`. The name is a value the
link is given, one per core.
**Why:** going remote by surprise would hide where commands run. A bypass key would be pressed.
**Rules out:** trust on first use, and a prompt to accept a new key.
