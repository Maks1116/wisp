---
anchors: [src/build.ts#packageVersion, src/update/commit.ts#thisRelease, src/update/commit.ts#versionLine, tools/release.ts#release, tools/release.ts#nextVersion, src/update/changelog.ts#sections]
date: 2026-12-17
---
# Versions are calendar versions, and a release is the commit its tag names

`YYYY.MM.N`, N counting the month's releases from 0. `version` in package.json is the one source,
baked into a compiled build with `WISP_RELEASE`, set only when the build's commit is tag
`v<version>`. A checkout ahead of its tag prints its commit, never a version it is not:
`wisp 2cfd5ca (2026-12-17)` against `wisp 2026.12.0 (2cfd5ca, 2026-12-17)`. CHANGELOG.md has
`## Unreleased`, then `## <version> (<day>)` sections. `bun tools/release.ts` refuses a dirty tree
or another branch, moves Unreleased under the next version, sets package.json and prints the
commit, tag, build, push and `gh release create` steps. It runs none of them.
**Why:** a person decides when a release goes out, and a release is easy to tell by its date.
**Rules out:** semver, a version file beside package.json, and a script that pushes or publishes.
