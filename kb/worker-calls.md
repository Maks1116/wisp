---
anchors: [src/core/workers.ts#Workers.call, src/core/workers.ts#Workers.gone, src/core/workers.ts#WORK_MS]
date: 2026-12-14
---
# A worker call always answers, and its answer is only text

`Workers.call` sends `work { call, cwd, tool, input }` to the device the session recorded, by
device id rather than name, and waits for `work_done`. It always resolves: no worker connected,
the flag taken back, the link dropping mid-call and the deadline each give `ok: false` with a
sentence the agent reads, and the turn goes on. The deadline is `WORK_MS`, or a `run`'s own
timeout plus `RUN_SLACK_MS`. The `call` field names the work because `id` is the request number.
An answer for no waiting call is refused. Text past `WORK_TEXT_MAX` is cut. Of an agent tool's
answer the core reads nothing else: it becomes the MCP tool's result. A file step's `data` is
bytes or a listing that `listingOf` checks (kb/file-transfers.md).
**Why:** a worker on another machine is less trusted than the core and can vanish at any time.
**Rules out:** a worker that can make the core do anything but hand text to the model.
