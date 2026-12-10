---
anchors: [src/tui/views/transcript.ts#transcriptRows]
date: 2026-12-10
---
# A turn's "in" is all input tokens: fresh, cache read and cache written

The end line shows `input + cacheRead + cacheWrite` as `in` and `output` as `out`. **Why:**
that is what the model read for the turn; with Claude most of it is cache reads, so `input`
alone (a few tokens) would hide the size. The cost is the backend's own figure.
