---
anchors: [src/build.ts#buildIdOf, src/build.ts#buildId, src/core/server.ts#startCore]
date: 2026-12-10
---
# `welcome.core` is a hash of the code the core runs

`buildId` hashes (sha256, first 12 hex) the paths and contents of `src/core/**`, `protocol.ts`,
`build.ts`, `main.ts`, `package.json` and `bun.lock`, once per process: about 2 ms over 96 KB at
start-up. A client computes its own the same way (`Connection.build`) and compares. A mismatch
means the core predates the code on disk. **Why:** it is right for an edited working tree and
needs no git at runtime. The commit plus a dirty flag would need git and still not say *what* is
dirty. The faces (`src/tui`, `src/client`) are left out, so a UI change does not call the core stale.
`src/build.ts` is the one module besides `protocol.ts` that core and clients share: it
reads files, which `protocol.ts` must not.
