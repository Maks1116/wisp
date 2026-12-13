---
anchors: [test/support/web-browser.ts#launch, test/support/web-browser.ts#quiet, test/support/web-browser.ts#builtWeb, test/support/web-browser.ts#browserFor, test/web-browser.test.ts, test/web-inert.test.ts]
date: 2026-12-13
---
# The page is tested in a headless Chromium over the DevTools protocol, with no library

One headless Chromium (`WISP_BROWSER`, else Helium or the usual names) serves a test process,
and each `launch` is a page in a browser context of its own at 390 by 844, collecting console,
exceptions and CSP reports. A shell around the browser ends it with the process, since bun test
runs no exit handlers. The tests run whenever one is found and are skipped otherwise, each file
printing one `SKIPPED` line saying so. `quiet` turns off the extensions it ships from its own
extensions page: Helium's uBlock Origin sees every request and stalled a page's first ones for
seconds. `builtWeb` builds the page once per process. A reconnect can finish within one frame,
so it is seen as a new connection through the test's TCP proxy.
Notifications run against a fake push service: headless Chromium cannot subscribe to a real one.
**Why:** the page's own policy and timing only show in a real browser. **Rules out:** a DOM shim
standing in for the end to end test, and Playwright as a dependency.
