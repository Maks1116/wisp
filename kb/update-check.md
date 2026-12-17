---
anchors: [src/update/check.ts#checkUpdate, src/update/apply.ts#pullRelease, src/update/check.ts#updateSettings, src/update/commit.ts#thisCommit]
date: 2026-12-17
---
# wisp asks GitHub for the latest release, or how far its commit is behind main

`[update] follow` picks. Unset, a compiled wisp follows releases and a checkout follows commits,
as it is run. Releases: `releases/latest`, news only when its tag is newer than package.json's
version, shown as `2026.12.1 available`. A 404 is no release yet and says nothing. Commits:
`compare/<sha>...main`, and on a 404 `commits/main` to say main differs. Once every 6 hours per
commit and setting, kept in `update.json`, with only `User-Agent: wisp`, 5 s at most. Any failure
says nothing. `check = false` turns it off, `repo` names a fork, and `WISP_UPDATE_CHECK=off` keeps
tests off GitHub. `wisp update` following releases moves main to the tag only as a fast-forward.
**Why:** anonymous GitHub allows 60 requests an hour per address. **Rules out:** checking from the
core, which may be older than its clients, and a checkout told about releases it runs ahead of.
