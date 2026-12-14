---
anchors: [src/web/style.css, src/web/view.ts#render, src/web/index.html, src/web/screens.ts#sessionsScreen]
date: 2026-12-14
---
# The page looks like the terminal: one monospace face, two columns, thin rules

The page uses the terminal's palette and a monospace face throughout, with 1px rules and no
rounded corners, shadows or cards. A wide screen has the sidebar (computers, folders, sessions,
the open one behind `▌`) beside the pane, and `/sidebar` or ctrl+b hides it. Under 900px the
page is one column, the sidebar a drawer from `≡`, and rows grow to 40px for a thumb. Markers
drawn from data (diff numbers and signs, copy labels) come from CSS `attr()` and `::before`, so a
selection copies only the text. The spinner is the terminal's braille, stepped by CSS.
**Why:** friends use the page instead of the terminal, and should recognise it at a glance.
**Rules out:** web fonts, and a separate phone layout with its own markup.
