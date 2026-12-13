# Lending a folder of your Windows machine to a wisp core

Someone runs a wisp core on their own computer. With this, the coding agent in their sessions can
work on a project folder of yours: change its files and run commands in it. The agent
itself runs on their computer. Only its tool calls come to yours.

## What it lets the other side do

Think of it as giving them a terminal on your machine, as you, while it runs.

- File reads and changes stay inside the folder you give, links included.
- Commands do not. A command runs in PowerShell as your Windows user, starting in that folder, and
  can reach anything your user can, other folders and the network included.
- Each change and each command is approved by the person at the core before it runs, but you
  are trusting that person and their machine.

So use a throwaway copy of a project, or better a virtual machine, not your everyday account.

## Setting it up

1. Download `wisp.exe` from the link the core's owner gives you and put it somewhere you keep
   programs, for example `C:\Tools`.
2. The owner sends you a ticket, a line starting with `wisp1:`. It works once, for five minutes.
3. In PowerShell, go to the project folder you want to lend and run:

   ```
   cd C:\path\to\project
   C:\Tools\wisp.exe join <ticket>
   ```

   That pairs your machine with their core and starts lending the folder. Your machine shows up
   under its computer name. Add `--name NAME` to choose another, for example `anns-laptop`.

It prints a line when it connects, one line for each command or file it handles, and a line when
the connection drops. It connects again by itself.

Next time, no ticket is needed. Run `wisp.exe join` in any project folder, or give one with
`--dir C:\path\to\other`. Only one folder is lent at a time: starting a second `join` stops the
first, which says so.

`wisp.exe cores` lists the cores you paired with. What wisp keeps is in `%APPDATA%\wisp`. The
key file there is protected only by your Windows user account.

## Stopping it

- Press ctrl+c in its window, or close the window. Nothing reaches your machine after that.
- To stop for good, run `.\wisp.exe cores forget CORE`, and ask the owner to remove your device.
  If the owner removes it first, `wisp.exe join` stops by itself.
