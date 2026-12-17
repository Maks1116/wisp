# Changelog

## 2026-12-17

- wisp says when main has new commits, and `wisp update` or /update pulls them
- A launch screen with the logo, this wisp's commit and what is new
- /changelog and `wisp changelog` show this list
- `wisp install` puts a built wisp in ~/.local/bin
- An installed wisp updates itself from the folder it was built in
- Long text in a one-line field scrolls instead of being cut off
- Yolo mode: `[core] yolo = true` allows it here, and a guest can turn it on for their own computer
- The "Don't ask" mode is now called Strict
- Reading a picture on another computer gives the agent the picture, not its bytes
- /add-dir adds a folder to a session, and on another computer only the person there can add one
- fetch_file brings a file from another computer once the person there allows it
- Every folder a computer lends is listed under it in the sidebar, and a session can start in any
- a - add folder and x - remove folder in the sidebar, kept across restarts
- /send and `wisp send` send a file to another computer
- Sessions on a computer that lends a folder can use that computer's own MCP servers
- /mcp lists those servers and turns each on or off
- /mcp and `wisp mcp` add and remove servers, by command, URL or pasted JSON
- On Linux the core and each session run in systemd units of their own, so running out of memory stops one session and not wisp

## 2026-12-14

- A prompt keeps its line breaks in the conversation
- The agent's questions are answered from a form, not allowed or rejected
- A phone layout for the web client
- Files can be sent between computers, from the terminal and the web
- The web client shows what the terminal client shows
- The guest note wraps, and /note reads a long one

## 2026-12-13

- Each guest can have their own accounts, with a fallback when a limit is hit
- Models load for a session on another computer
- New folders from inside wisp, and a computer can share another folder
- Notes from the owner to guests
- Less text on every screen
- A guest's session carries nothing of the owner's machine or instructions
- /devices lists the computers you are connected to, and forgets one
- The sidebar picks the computer and folder a session runs in
- An invited computer lends one folder and touches only its own sessions
- Bare `wisp` opens the terminal client, with a first-run screen when nothing is set up
- A Linux and a Windows build of the whole program
- A tray icon for the core, and the logo on the web page
- /invite, and `wisp join` to pair and share the current folder in one command
- Sessions whose tools run on another computer
- Account limits kept fresh, and `wisp limits`

## 2026-12-12

- Pictures in prompts: paste, attach and see them in the terminal and on the phone
- A long session no longer stutters on the phone when the keyboard opens
- Key hints read "key - action"
- Subagents in the conversation, with what they were asked and an overview
- The latest limits are kept across a restart
- One client for several computers, and introducing a device to other computers
- Push notifications on the phone
- A relay, and a web client for the phone
- Pairing by ticket or code, over an encrypted channel
- A device can unpair itself, and the ticket QR opens the web client

## 2026-12-11

- The prompt has room around it, and the status bar stands apart
- The status bar can be walked from the prompt, and a key moves to the next account
- Each response names the account that produced it
- A settings screen where every setting can be edited, accounts included
- The model and account show before the first prompt
- Account profiles, with an optional switch when a limit is hit
- The context size updates during a turn
- Queued prompts, @ file completion, and archiving and deleting sessions
- A changes pill with a list of changed files
- Code highlighted by language, and edits drawn as diffs
- Model badges, and /clear
- Compaction, agent-started turns and mode names in the conversation
- /exit as another name for /quit
- A picker for the model, effort and permission mode

## 2026-12-10

- A notice when the core is older than the client, and `wisp restart`
- Session titles from Claude Code, denied calls, a right-click menu, and rename
- wisp: a core that keeps sessions, and a terminal client
