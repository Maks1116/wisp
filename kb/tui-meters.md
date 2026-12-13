---
anchors: [src/tui/views/parts.ts#meter, src/tui/views/parts.ts#resetTime, src/tui/views/parts.ts#windowLabel]
date: 2026-12-13
---
# Meters show the used part in grey on the left and what is left in its status colour

Ten cells of the same `━`: the used part in `meterSpent` (grey), the rest in `success` at half
or more left, `warn` from 20%, `error` below. Used grows from the left for context and limits
alike (`[layout].meterUsedFirst = false` mirrors both). `meterSpent` sits a step below
`textMute`, so the used part does not read as part of the dim label beside it. Only windows named in
`[layout].limits` show, labelled from `limitLabels`. **Why:** the owner read one colour with a
thinner tail as a single line. Colour now carries the meaning, so both parts share a weight.
Backends report windows we do not control (`seven_day_overage_included`), so showing is
opt-in. `meter` builds a cell list first, so a marker (an auto-compact threshold) is one
cell overwritten at its fraction.
