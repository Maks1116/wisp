---
anchors: [src/tui/views/launch.ts#launchRows, src/tui/views/launch.ts#logoText, src/update/changelog.ts#unseen]
date: 2026-12-17
---
# The launch screen gives way in order: logo, then news, then blank rows

With no session shown the pane centres the logo, the version, date and commit (`launchLine`), main's news, the changelog lines not
seen here, then its own lines. A short pane drops the logo, then the changelog lines. Kitty
graphics draw the logo as a PNG rasterized from assets/wisp.svg. Elsewhere it is braille dots.
Every line is marked seen at launch (`changelog-seen`, by text, so a line seen under
Unreleased stays seen once released), and a first launch shows none.
The keys are `alt+u` and `alt+c`, not letters: a first prompt starting with u or c would open a
panel instead.
**Why:** a terminal of any size still shows the prompt hint.
