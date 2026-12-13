---
anchors: [src/tui/views/tool.ts#toolRows, src/tui/views/tool.ts#questionBlock]
date: 2026-12-13
---
# An open question is drawn under the tool call it asks about

An open question is the `warn` block directly under the call it asks about (matched by
`call`). Once answered it takes no line: a rejected call reads `rejected by you` in `warn`
with a dim title, a withdrawn one `withdrawn`, "always" says so, and a plain allow shows the
`allowed` glyph, empty by default. **Why:** after answering, the owner's transcript repeated
each call's title on its own line ("? Write hi.sh   Allow"). A rejection is the person's
choice, not a tool failure, so it is never `error`. A call a rule denied (`result.denied`)
reads `denied: reason` the same way.
