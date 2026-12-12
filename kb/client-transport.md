---
anchors: [src/client/connection.ts#connect, src/client/connection.ts#Dial, src/client/connection.ts#unixSocket]
date: 2026-12-12
---
# The connection runs over any transport of whole JSON lines

`connect` takes a socket path or a `Dial`. A dial opens a stream and returns `send` and `close`.
It calls back with each whole line and once when the stream ends. `unixSocket` is the local one,
buffering writes while the socket drains. `channel` adapts the encrypted `dial()`, which sends
the hello itself (`greeted`). A `pending` before the welcome rejects with `Unpaired`.
A request over `MAX_LINE` is refused here with `too_large`, since the core cannot say which
request a line it would not read was. An `error` with no `id` goes out as a status push, and the
UI shows it as a notice. `read_image` replies `image`.
**Why:** the encrypted channel and a relay come next, and the protocol code should not change.
**Rules out:** a pending request left hanging by an answer that names no request.
