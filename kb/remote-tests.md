---
anchors: [test/support/remote.ts#device, test/core-remote-volume.test.ts]
date: 2026-12-12
---
# Remote tests read refusals with `failing()`, not `expect(...).rejects`

Bun 1.4.5 loses WebSocket frames when the server and the client share one process and the test
waits with `expect(p).rejects` on a promise still pending. That call runs a nested event loop.
Plain `Bun.serve` and `WebSocket` show it with no wisp code. `.then` does not, a plain script does
not, and two processes do not. The core's `ws.send` reported every lost frame as sent. Real use
has the core and its devices in separate processes and no synchronous waits, so it cannot hit
this. The test device fails its waiting requests when the channel closes, so a repeat fails fast.
**Why:** a hang gives no message to go on, and the cause is outside wisp.
**Rules out:** `.rejects` on a pending remote request until a Bun upgrade is checked against it.
