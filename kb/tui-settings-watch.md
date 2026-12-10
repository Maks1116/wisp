---
anchors: [src/tui/settings.ts#watchConfig]
date: 2026-12-10
---
# The settings file is watched through the nearest folder that exists

The watch sits on the file's folder, or while that is missing on its nearest existing parent,
and moves down as the folders appear. **Why:** editors save by writing a new file and renaming
it over the old one, which ends a watch on the file itself; and a first config is usually
created after the UI is already running. **Rules out:** re-checking on a timer (a lag, and
work every tick for a file that rarely changes).
