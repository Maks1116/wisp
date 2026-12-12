---
anchors: [src/client/plain.ts#plainLine]
date: 2026-12-12
---
# A collapsed subagent's report is flattened markdown

A subagent's summary is markdown. Collapsed, both clients show its first line or two, where
raw marks such as `**` and code fences read as noise. `plainLine` drops the marks and keeps
the words. Expanded, the report is drawn as markdown like any message.
