---
anchors: [src/web/usage.ts#usageScreen, src/client/limits-cli.ts#windowName]
date: 2026-12-14
---
# The usage view shows every account's windows, as `wisp limits` prints them

Each account the device may see, with its plan, how old the numbers are, and each window as a
wide meter, percent used and when it resets. `refresh` asks the core with `refresh_limits`.
A guest gets no refresh, since the core refuses it, and sees only the accounts and limits the
core sends it. Reached from a window in the bar and from the sidebar.
**Why:** a friend on a shared account wants to know how much is left before asking.
