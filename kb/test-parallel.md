---
anchors: [package.json, test/support/isolate.ts, test/support/web-browser.ts#launch]
date: 2026-12-13
---
# `bun run test` runs the test files in parallel, and a test waits on what it checks

`bun run test` is `bun test --parallel`, one worker process per core, about 13 s where one
process takes about a minute. bunfig.toml has no key for it, so plain `bun test` stays serial.
It is safe because every server listens on port 0, every folder is a fresh temp one, and each
worker loads `isolate.ts`. A test waits on the condition it then asserts, never on a fixed
sleep or on an earlier state such as "connected": under twelve workers the order of things
that are only usually ordered changes, and fixed sleeps either fail or cost time.
**Why:** the serial suite took over two minutes. **Rules out:** a fixed port, a shared folder,
and a sleep standing in for a wait, except where a test checks that nothing happens.
