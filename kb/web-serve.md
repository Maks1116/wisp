---
anchors: [src/web/serve.ts#serveWeb, src/web/serve.ts#LOCAL_CSP, src/web/build.ts#manifest]
date: 2026-12-12
---
# `wisp web` serves the bundle on loopback, and no service worker is installed

`wisp web [--port N]` builds `dist/web` and serves it on 127.0.0.1 (7430 by default) with
`script-src 'self'`, `style-src 'self'` and `connect-src 'self' ws: wss:`. Nothing is inline and
nothing is evaluated. It adds `<meta name="wisp-served" content="local">`, which lets the page
dial a core's own address. A relay serves the same folder without it. The manifest and icons
make it installable. Chrome no longer needs a service worker for that and iOS never did.
**Why:** a worker would cache what a relay serves, and an update could stick. **Rules out:**
caching, a CDN, and listening on anything but loopback.
