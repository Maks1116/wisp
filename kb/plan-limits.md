---
anchors: [src/core/claude-results.ts#limitWindows, src/core/server.ts#startCore]
date: 2026-12-10
---
# Plan limits come from `rate_limit_event`

Claude Code sends `rate_limit_event` (sdk.d.ts `SDKRateLimitEvent`) before a request, on a
plan sign-in. Seen on a real turn: `rateLimitType: "five_hour"`, `utilization: 0.28` (a fraction:
the driver multiplies by 100), `resetsAt: 1796946000` (epoch seconds: the driver multiplies by
1000 to match `Event.at`), plus `unifiedWindows` with both `five_hour` and `seven_day`, which
sdk.d.ts does not declare. `limitWindows` uses `unifiedWindows` when present, else the one
documented window. The core keeps the latest list per backend, sends it after `welcome`, and
broadcasts only when it changes.
**Rules out:** `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET()`, which says so.
