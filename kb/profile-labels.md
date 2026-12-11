---
anchors: [src/core/profiles.ts#readProfiles]
date: 2026-12-11
---
# A profile can carry a label, the built-in one too

`[profiles.<name>] label = "..."` goes out as `Profile.label`. `[profiles.default]` may hold a
label and nothing else. A `dir` there is named as a problem and ignored.
**Why:** the smallest shape: the same table as every other profile, with the one key that makes
sense for a folder wisp does not choose.
**Rules out:** a separate `defaultLabel` key, or letting `default` point at another folder.
