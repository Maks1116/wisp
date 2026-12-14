---
anchors: [src/web/phone.ts#startPhone, src/web/phone.css, src/web/ask-card.ts#askCardEls, src/web/view.ts#render, src/web/where.ts#placeList]
date: 2026-12-14
---
# On a phone the page is made for a thumb, in the terminal's look

A one-row header (menu, title that renames on a tap, a state dot), the conversation, the bar's
one row, then the prompt: full width, up to six lines, 16px so iOS does not zoom, one button that
sends, stops a turn, or queues once typed. Picture and `/` sit under it. Lists are sheets from
the bottom with 44px rows, closed by a tap beside them, a drag down, or back. A question waits in
a card over the prompt with a full-width button per answer and what it does, no letter keys. The
drawer covers the page, opens from the menu or a swipe from the left edge, and a picked folder
offers "New session here" in place of a path to type. The body follows `visualViewport` (`--vvh`, `--vvt`).
**Why:** the owner found the terminal layout squeezed into 390px unusable.
**Rules out:** hover-only controls, and the browser's zoom and refresh gestures over the page.
