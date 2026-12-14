---
anchors: [src/core/questions.ts#checkAnswers, src/core/questions.ts#toolAnswers, src/core/questions.ts#questionsFrom, src/tui/ask-form.ts#formKey, src/web/ask-form.ts#questionsForm]
date: 2026-12-14
---
# The agent's own questions are answered, never allowed

`AskUserQuestion` reaches `canUseTool` like a permission, in every mode and in sessions on
another computer. wisp sends it as `asked` with `questions` and the one choice `dismiss`. `answer`
with choice `answer` carries one `{ picked, other }` per question. The core checks the labels,
one answer for a single question and 2000 characters at most, then resolves allow with
`updatedInput.answers` keyed by question text, several picks joined by ", " as the SDK types it.
Dismissed, each question reads `[No preference]`. A cancel or withdrawn turn denies as for any ask.
An older client shows only Dismiss. A prompt typed while it waits queues and answers nothing.
**Why:** allowed with no answers, the tool returned nothing and the agent went on blind.
**Rules out:** `annotations.unanswered`, which Claude Code takes only from sessions declaring it.
