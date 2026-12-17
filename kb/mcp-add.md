---
anchors: [src/worker/mcp-edit.ts#parseServer, src/worker/mcp-edit.ts#addServer, src/tui/mcp-form.ts#formKey, src/worker/mcp-cli.ts#mcpCli, src/config-edit.ts#applyEdit]
date: 2026-12-17
---
# A server is added in the wisp config of the computer it runs on

`a - add` in /mcp asks for a name, then a command line, an `http(s)://` URL or one server's pasted
Claude Code JSON, then `KEY=value` or `Name: value` lines. `wisp mcp add` and `remove` do the same.
It is written as `[mcp.NAME]` with config-edit.ts, so comments and other tables stay. `x` then `y`
removes one of the config, never one of a folder's `.mcp.json`. A `worker_mcp` list reads the
config again, so it starts without a restart. Env and header values are written here only: the
list sends names, sources, states and counts, the form shows a line's name once added.
Left out: editing in place, env for a URL server and headers for a command, sse but by JSON.
**Why:** people copy servers from READMEs, and their keys stay on their own computer.
