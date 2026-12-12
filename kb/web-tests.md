---
anchors: [test/support/web-browser.ts#launch, test/support/web-browser.ts#browserFor, test/web-browser.test.ts, test/web-inert.test.ts]
date: 2026-12-12
---
# The page is tested in a headless Chromium over the DevTools protocol, with no library

`launch` starts the machine's Chromium (`WISP_BROWSER`, else Helium or the usual names) headless
on a temp profile, at 390 by 844, and collects console, exceptions and CSP reports. The tests run
whenever one is found and are skipped otherwise, each file printing one `SKIPPED` line saying so. Helium ships uBlock Origin built in, which holds connections and
reloads every tab loaded before it finished starting: `settled` waits for it first. A reconnect
can finish within one frame, so it is seen as a new connection through the test's TCP proxy.
Notifications run against a fake push service: headless Chromium cannot subscribe to a real one.
**Why:** the page's own policy and timing only show in a real browser. **Rules out:** a DOM shim
standing in for the end to end test, and Playwright as a dependency.
