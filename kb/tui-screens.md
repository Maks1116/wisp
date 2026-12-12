---
anchors: [src/tui/views/screen.ts#drawFooter, src/tui/views/screen.ts#onScreen, src/tui/views/status.ts#screenAlert, src/tui/views/frame.ts#helpPane, src/tui/settings-screen.ts#settingsKey, src/tui/devices.ts#devicesKey]
date: 2026-12-12
---
# Settings, devices, the ticket and the keys take the whole pane

No sidebar, prompt box or bar under them. One dim line at the bottom holds the selected row's
keys and how to leave, with `↓ more below` or `↑ more above` in accent when rows are hidden. Of
the bar only the notice and an unhealthy connection stay, on a line above it. A picker opened
from a row takes the bottom as before. The screens take every key but quit, quit if empty and
suspend, so typing never reaches the hidden prompt and a draft is there on return. On devices
the settings key opens settings, and on settings the devices key opens devices. The ticket
screen puts its countdown on the heading: a relay ticket fits 39 rows at 80 columns.
**Why:** the prompt and the bar did nothing there, and the rows matter for the QR code.
**Rules out:** hints inside the selected row, and a bar that only half applies.
