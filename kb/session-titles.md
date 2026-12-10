---
anchors: [src/core/session.ts#titleFrom, src/core/session.ts#Session.prompt, src/core/session.ts#Session.setTitle]
date: 2026-12-10
---
# A session without a title takes its first prompt's first line

`create_session` without a title records `session_created` with `title: ""`. The first prompt
then records `session_titled` by `core` right after it: the first non-empty line, trimmed, at
most 80 characters (`titleFrom`). A session is "titled" once any non-empty title exists, from
creation or `session_titled`, so a person's `set_title` (same rule, and empty is `bad_request`) or
an earlier prompt means no automatic title again, and reopening a log derives this from its events.
A title the backend makes up replaces the core's or an earlier backend title, never a
person's (`claude-titles`). **Why:** an empty created title is what lets a reopened log tell "never titled" from "titled
at creation". A placeholder such as the folder name would be indistinguishable. Faces show
something of their own (the folder) while the title is empty.
