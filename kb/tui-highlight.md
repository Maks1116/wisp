---
anchors: [src/tui/highlight.ts#highlight, src/tui/markdown.ts#codeBlock, src/tui/markdown.ts#chopSpans]
date: 2026-12-11
---
# Code is coloured by our own small tokenizer, by fence tag or file extension

`highlight` scans a block once for comments, strings, numbers and constants, keywords, and
capitalised names as types, with one table per family (JS and TS, Python, Rust, Go, C-like,
shell, JSON, TOML and YAML). Kinds map to `codeKeyword`, `codeString`, `codeNumber`,
`codeComment` and `codeType` in `[theme.colors]`. An unknown language stays plain. Lines past
`HIGHLIGHT_MAX_LINES` stay plain. The rows live in the per-item memo, so a block is scanned only
when its message or call changes. An unclosed fence or string colours to the end and never throws.
**Why:** about 170 lines with no dependency (the project allows none without a reason), and
tokens come out as spans directly. **Rules out:** highlight.js or Shiki: HTML or a wasm grammar
engine to parse back, for colours we can name in a theme.
