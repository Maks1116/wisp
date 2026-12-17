---
anchors: [src/worker/files.ts#read, src/worker/files.ts#picture, src/core/workers.ts#workImage, src/core/claude-worker.ts#workerTools]
date: 2026-12-17
---
# Read on another computer gives a picture as a picture

`read` looks at a file's first bytes: a PNG, JPEG, GIF or WebP comes back as `work_done.image`,
which the read tool hands the model as an MCP image block beside a line with its type, size and
bytes. It is capped at `MAX_IMAGE_BYTES`, as a prompt's picture is, so it fits one message, and at
8000 pixels a side. Past either the agent is told to shrink a copy with `run`. A PDF and any other
file with a NUL byte early on are refused with what to do instead. A notebook is JSON and reads
as text. The core passes on only the four types, as base64, within the cap.
**Why:** text of a picture's bytes was 12 useless lines, and the model can see pictures.
**Rules out:** PDF pages for the model (MCP has no document block), and shrinking on the worker.
