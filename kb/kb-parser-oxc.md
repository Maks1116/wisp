---
anchors: [tools/kb/symbols.ts#symbolsInSource, tools/kb/symbols.ts#symbolsOf]
date: 2026-12-10
---
# Symbols are found with oxc-parser

`symbolsInSource` parses TypeScript with `oxc-parser` (a dev dependency, native binding) and reads
line ranges off the AST. **Why:** it is synchronous, in-process, needs no project, tolerates syntax
errors and gives UTF-16 offsets that match JS string indexes.
**Rules out:** TypeScript 7's own API: `typescript` itself exports only the version, parsing
lives in `typescript/unstable/*`. The sync client crashes under Bun (`stdout._handle.fd` is
undefined) and the async one spawns the native compiler and only answers for files in a tsconfig
program, which makes a lookup async and fixtures awkward. Also ruled out: regexes and brace
counting, which strings, templates and comments break.
