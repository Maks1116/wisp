---
anchors: [src/web/worker.ts#serveWorker, src/web/sw.ts, src/web/main.ts#takeTarget, src/web/push.ts#startPush]
date: 2026-12-12
---
# The worker shows every push under its tag, and a tap opens that session

`serveWorker` handles `push`, `notificationclick`, `pushsubscriptionchange`, install and
activate, takes over at once, caches nothing and has no fetch handler. Every push shows a
notification, even one it cannot read ("wisp has something for you"), since Safari drops
subscriptions that show nothing. A page visible on that session, named by `?core=&session=` in
its address, gets it shown and closed at once. The title uses this device's name for the core,
read from IndexedDB, else the short key. A tap posts `wisp-open` to an open page and focuses
it, or opens `?core=&session=`. `openTarget` takes a core only as exactly 8 hex and a session
only as up to 64 plain characters, wherever they come from. Showing a session closes its notifications. Registered with
`updateViaCache: "none"`, so a new bundle is fetched past any cache.
**Why:** the core cannot clear a notification. **Rules out:** a worker that serves the app.
