---
anchors: [src/relay/static.ts#securityHeaders, src/relay/static.ts#serveStatic]
date: 2026-12-12
---
# A relay serves the web client with strict headers and no way out of its folder

`--files` names a folder served at `/`, GET and HEAD only, with types from the file name and
`index.html` for folders, never a listing. A path with `..`, a backslash or a NUL, or that resolves
outside the folder through a link, is not found. Every answer carries a CSP allowing scripts and
connections to the relay itself only, `frame-ancestors 'none'`, no referrer and nosniff. `/health`
answers "ok". TLS comes from a reverse proxy (deploy/), or `--cert` and `--key`.
**Why:** the page holds the device's key, so injected or framed script would own the device.
**Rules out:** inline scripts, third-party origins, and directory listings.
