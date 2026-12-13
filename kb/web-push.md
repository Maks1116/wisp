---
anchors: [src/web/push.ts#startPush, src/web/push.ts#blocker, src/web/push-browser.ts#browserPlatform, src/web/push-view.ts#pushSection, src/web/push-shapes.ts]
date: 2026-12-13
---
# Notifications stay off until a tap, with one worker registration and subscription per core

Each core signs with its own VAPID key and a registration holds one subscription, so each core
gets `sw.js` registered under `push/<8 hex>/`. A tap calls `requestPermission` before any await,
as iOS needs, then each core is asked `push_info` and given the browser's subscription if its
`endpoints` lack it. Stale endpoints are removed, and the kinds sent when they differ. A connect
of the attached core checks again, which renews a lost subscription and covers a core paired
while on. Off and forget unregister here and ask the core to drop it. The row says what is true:
unsupported, home screen first on iOS, blocked, on per core, or the reason it failed.
`pushsubscriptionchange` resubscribes in the worker where a browser fires it, and the page sends
the new endpoint on its next connection. All shapes live in `push-shapes.ts`.
**Why:** a subscription is bound to one key. **Rules out:** one shared key, asking on load.
