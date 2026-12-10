---
anchors: [src/core/claude.ts#claudeDriver]
date: 2026-12-10
---
# `tool_result.denied` comes from the `permission_denied` message

A call refused by a rule, mode, classifier or headless auto-deny gets no `canUseTool` round; its
tool result is only `is_error` plus text. Claude Code also sends `system`/`permission_denied`
(sdk.d.ts `SDKPermissionDeniedMessage`) with the `tool_use_id`; the driver keeps it and marks the
matching `tool_result` with `denied` (`reason`: `decision_reason`, else `decision_reason_type`).
Calls that went through `asked` are never marked. **Not covered:** that message is best-effort,
and per sdk.d.ts PreToolUse hook denies and path-scoped Read/Edit/Write deny rules never send
one. `result.permission_denials` lists denials only at turn end, after the results were recorded;
the log is append-only, so it is not used to mark them afterwards.
