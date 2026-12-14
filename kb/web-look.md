---
anchors: [src/web/style.css, src/web/phone.css, src/web/view.ts#render, src/web/index.html, src/web/screens.ts#sessionsScreen]
date: 2026-12-14
---
# The page looks like the terminal: one monospace face, thin rules, two layouts

The page uses the terminal's palette and a monospace face throughout, with 1px rules and no
rounded corners or shadows. Over 768px (tablets too) the sidebar (computers, folders, sessions,
the open one behind `▌`) sits beside the pane, and `/sidebar` or ctrl+b hides it. Up to 768px
the phone layout of phone.css applies (kb/web-phone.md). The few parts drawn for one layout only
carry `phone-only` or `wide-only`. Markers drawn from data (diff numbers and signs, copy labels)
come from CSS `attr()` and `::before`, so a selection copies only the text. The spinner is the
terminal's braille, stepped by CSS.
**Why:** friends use the page instead of the terminal, and should recognise it at a glance.
**Rules out:** web fonts, and the desktop layout squeezed onto a phone.
