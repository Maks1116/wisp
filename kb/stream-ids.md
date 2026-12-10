---
anchors: [src/core/claude.ts#claudeDriver]
date: 2026-12-10
---
# Message and delta ids are `<message id>:<block index>`

With `includePartialMessages`, text and thinking stream as `stream_event`s whose
`content_block_delta` carries the block `index`. The message id comes from the preceding
`message_start` (tracked per parent tool call, since subagents stream too). The finished blocks
then arrive as `assistant` messages, one block each, several sharing a `message.id` (sdk.d.ts,
`SDKAssistantMessage`), so counting blocks per message id gives the same index.
**Why:** a client must match a finished `message` to the deltas it replaces.
