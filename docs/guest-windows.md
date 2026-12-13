# Joining someone's wisp from Windows, as a guest

Someone runs wisp on their own computer and invites you. Claude then works in a project folder of
yours: it changes files there and runs commands in it. Claude itself runs on their computer. Only
its tool calls come to yours, and only while wisp is open on yours.

## What it lets the other side do

Think of it as giving them a terminal on your computer, as you, while wisp is open.

- File reads and changes stay inside the folder you opened wisp in, links included.
- Commands do not. A command runs in PowerShell as your Windows user, starting in that folder, and
  can reach anything your user can, other folders and the network included.
- Each change and each command is approved by the person who invited you before it runs, but you
  are trusting that person and their computer.

So use a throwaway copy of a project, or better a virtual machine, not your everyday account.

## Get the file

Download `wisp.exe` from the link the person who invited you gives you. Put it in the project
folder you want Claude to work in, or somewhere you keep programs, for example `C:\Tools`.

## Paste the invite

They send you an invite, a line starting with `wisp1:`. It works once, within five minutes.

Open `wisp.exe` from the project folder: double-click it there, or in PowerShell run

```
cd C:\path\to\project
C:\Tools\wisp.exe
```

Pick Join with an invite and paste it. That is the whole setup. wisp says once that this folder
is available to their computer while wisp is open. Your computer shows up on theirs under its
computer name.

## Type

Type a prompt and press enter. Claude works in this folder, and you see its work as they do. You
see only your own computer's sessions.

Next time no invite is needed: open wisp in any project folder and that folder is shared until
you close it. wisp does not share your whole home folder or a whole drive. Open it in a project
folder instead.

For a computer with no one at it, `wisp.exe join --headless` shares the folder without opening
wisp, until stopped.

What wisp keeps is in `%APPDATA%\wisp`. The key file there is protected only by your Windows user
account.

## Stopping it

- Close wisp. Nothing reaches your computer after that.
- To stop for good, run `wisp.exe cores forget NAME`, and ask the person who invited you to remove
  your device.
