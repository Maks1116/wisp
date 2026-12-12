---
anchors: [src/client/identity.ts#deviceKey, src/client/cores.ts#rememberCore, src/client/cli.ts#pairCommand, src/client/channel.ts#pair, src/client/channel.ts#firstOpen]
date: 2026-12-12
---
# This device keeps one key and a list of the cores it paired with

`device.key` in `$XDG_CONFIG_HOME/wisp` holds the private key in hex, made on first use with mode
0600, refused when others can read it, and never printed. `cores.json` (0600) keeps each core's
name, pinned key and addresses. `wisp pair <ticket>` pairs at once. Its addresses are dialled
250 ms apart and the first handshake wins. `wisp pair host:port` shows the code, waits, then asks. `--name`
names this device (the hostname by default), `--as` the core (its host by default).
`wisp cores` lists them and `wisp cores forget NAME` drops one. The code is the one `dial()`
worked out, never `pending.code`, printed in groups of four (eight digits as `4829 1357`).
**Why:** a device is a key, and the client must know whom it pinned without asking anyone.
**Rules out:** storing the key in a config file the owner edits, and showing a code the core sent.
