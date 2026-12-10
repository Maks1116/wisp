---
anchors: [src/tui/views/transcript.ts#transcriptRows]
date: 2026-12-10
---
# A turn's "in" is all input tokens: fresh, cache read and cache written

The end line shows `input + cacheRead + cacheWrite` as `in` and `output` as `out`. **Why:**
that is what the model read for the turn. With Claude most of it is cache reads, so `input`
alone (a few tokens) would hide the size. The cost is the backend's own figure. A turn
that spent nothing (every count and the cost zero, as for a slash command the backend answers
itself) has no end line: it would only say `0.0s   0 in  0 out`.
