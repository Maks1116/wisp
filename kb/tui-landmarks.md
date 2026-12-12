---
anchors: [src/client/landmarks.ts#landmarkOf, src/tui/views/transcript.ts#markLine]
date: 2026-12-11
---
# A switch the core made and a fresh start are rules where they happened

Each view keeps landmarks at the turn and item count they came after: compactions,
`agent_profile` events with a `reason`, and every `agent_fresh`. A switch reads
`── profile work   default reached its limit ──` in `textMute`. A fresh start reads
`── context not carried over   <reason> ──` in `warn`. A profile chosen by a person draws nothing
in the transcript (the pill and the notice say it).
**Why:** a fresh start means the agent forgot the conversation, which the owner must not miss.
A switch on limit is the core acting alone, so it is said where it happened.
**Rules out:** a notice that fades, and a line for every profile change.
