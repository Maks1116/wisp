---
anchors: [src/web/files.ts#progressArrived, src/web/files-view.ts#filesRows, src/web/ask-card.ts#askCardEls, src/web/state.ts#applyUpdate, src/web/link.ts#startLink]
date: 2026-12-14
---
# The page shows files between computers as the terminal does

`file_progress` keeps the latest word on each transfer, newest first: the bar shows those on their
way, and `/files` or the bar sheet's files row lists them all, a tap on one that arrived copying
its path. `file_received` is a line in the session open on the computer it came to. A
`file_offer` waits in the card over the prompt with Accept and Refuse until answered, ended or out
of time. A page is never a computer that receives, so today no core offers it one: the card is
there for when that changes. Sizes are said as src/files/names.ts says them, which a page cannot load.
**Why:** a person at the page should see what the agent sends, and where it landed.
**Rules out:** a page that answers offers it was not sent.
