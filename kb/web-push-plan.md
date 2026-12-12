---
anchors: [src/web/build.ts#manifest, src/relay/static.ts#securityHeaders, src/web/serve.ts#LOCAL_CSP]
date: 2026-12-12
---
# Notifications, when they come: the core sends Web Push itself, with only a title and a kind

Not built. The plan: the core makes a VAPID key pair (P-256, beside its device key, through
`src/durable.ts`) and gives its public half to the page. The page registers `sw.js` and
subscribes with it, then sends the subscription over the channel. The core encrypts each push to
that subscription (RFC 8291) and sends it to the browser's push service over HTTPS, with no relay
involved. A push says the session's title and the kind of event, such as "needs you" or
"finished", and nothing of the conversation. The worker shows it and opens the page on a tap. It
caches nothing and takes over at once on update. The policies allow it: a worker falls back to
`script-src 'self'`, and the browser reaches its push service on its own. On iOS (16.4 and on)
push works only for a page added to the home screen, asked from a tap, over https from the relay.
**Why:** no third party sees content, and the relay stays a pipe. **Rules out:** push via the relay.
