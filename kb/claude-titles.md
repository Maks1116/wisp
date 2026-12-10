---
anchors: [src/core/claude.ts#claudeDriver, src/core/session.ts#Session.fromDriver]
date: 2026-12-10
---
# Claude Code's own title is read from its transcript after each turn

In SDK mode Claude Code titles a conversation itself during its first turn: an `ai-title`
entry in its transcript (seen on every real run, for example "Capital of France", "Sleep 45
command"). No stream message announces it, but `getSessionInfo(id, { dir: cwd })` already has it
when the first `result` arrives, as `customTitle` (which is `customTitle || aiTitle`, while `summary`
falls back to prompts and is not used). A second turn left it unchanged. The driver reads it
after each turn and offers it as `title`. The session records it, by the agent, unless a person
gave the title. **Cost:** none of ours. Claude Code makes the call anyway (first turn `modelUsage`
had about 1170 input and 14 output tokens beyond the main request, none on the second turn), and
reading the title is a local file read. wisp never passes its title in, nor calls `renameSession`.
