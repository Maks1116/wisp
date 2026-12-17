---
anchors: [src/core/transfers.ts#Transfers.prepareFetch, src/core/transfers.ts#Transfers.askHolder, src/core/claude-files.ts#fetchGuard, src/worker/transfer.ts#WorkerFiles.request, src/tui/file-offers.ts#offerLine]
date: 2026-12-17
---
# fetch_file: the computer that holds the file says yes each time

`fetch_file {from, path, note}` brings a file of another computer to the session's, into its
inbox as a received file lands. The holder is asked with `file_request`, showing the path: a
screen that sent `watch_files` on the core's machine, or the person at a worker through its
`ask` handler. Nobody there is a no, in every mode, between the owner's own computers too. A
worker refuses a path outside what it lends before asking. After the yes the transfer runs as a
send: `[files] maxBytes`, SHA-256 and the per-pair queue. It lands without a second question
when the session's computer belongs to the session's person (`fetched`). A guest's session can
name only the owner's computer. Plan mode fetches nothing, and a subagent's call is denied.
**Why:** a file leaves a computer only with the yes of a person there.
**Rules out:** acceptFrom or auto for fetches, and a fetch by a subagent.
