---
anchors: [src/core/token-weights.ts#learnWeights, src/core/plan-rate.ts#planRate, src/core/limit-history.ts#LimitHistory, src/core/allowance.ts#planEstimates, src/core/allowance.ts#standing]
date: 2026-12-17
---
# A person's percent of an account is their weighted tokens times a rate learned from readings

Units: each kind of token times a weight per model. With `FIT_MIN_TURNS` priced turns a model's
weights are fitted by least squares on their cost, else the usual ratios (`FALLBACK_RATIOS`) are
scaled to its turns' cost, else to all turns'. `LimitHistory` keeps every change of a window's used
percent in `limit-history.json`. A span runs from a reading to the next at least `SPAN_MIN_POINTS`
higher in the same window, and its rate is the points over the ledger's units between them. The
rate is the median of spans, once there are `RATE_MIN_SPANS`. Before that a person's estimate is
their share of the window's units times its used percent. Stats show it with `~`.
**Why:** the owner wants allowances in percent of the plan, which the account reports only as a
whole. Spending outside wisp raises some spans, and a median shrugs that off where a mean would not.
**Rules out:** a span across a reset, which a later reset time or a falling percent marks.
