---
anchors: [src/client/transcript.ts#Transcript, src/client/transcript-types.ts#inner, src/client/transcript-types.ts#runningSubagents]
date: 2026-12-12
---
# The shared reducer builds the subagent tree once, for both clients

An event with `subagent` goes into that subagent's node. `subagent_started` hangs the node under
the Agent tool call named by `call`, else inside its `parent`, else in the turn. Events for a
subagent not started yet make a placeholder (`known: false`) that the start moves. An end
without a start makes the node ended. A late event or delta of a background subagent finds the
turn that holds it, so its output lands in its block after the turn ended. A question from a
subagent stays at the top of the turn with `subagent` set. A log with no subagent events gives
the flat items it always did. Tokens and tool counts come only with `subagent_ended`.
**Why:** both clients draw the same tree, and the order events arrive in is not the tree's.
**Rules out:** each client grouping subagent events on its own.
