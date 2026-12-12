---
anchors: [src/web/main.ts, src/web/build.ts#buildWeb, src/client/lines.ts#connectOver, src/web/session.ts#drawTurns]
date: 2026-12-12
---
# The web client is one static bundle that shares the terminal client's protocol code

`bun src/web/build.ts` (or `wisp web`) builds `dist/web`: `index.html`, `app.js`, `app.css`
(the Cinder palette from `DEFAULTS` as CSS variables), a manifest and icons. It shares
`src/wire`, `lines.ts` (all of `connection.ts` but the socket), `channel.ts`, the `Transcript`
reducer, landmarks, account labels and the terminal's Markdown parser, inline styles and
highlighter, drawn as HTML. No framework: `h()` builds elements and `region()` rebuilds a part
only when its key changed, so inputs keep focus. Turns are cached and rebuilt when they change.
Its own `tsconfig.json` adds the DOM types, and the root one leaves `src/web` out.
**Why:** two clients folding events apart would drift. **Rules out:** a framework, a CDN, web fonts.
