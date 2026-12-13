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

1. Download `wisp.exe` from the link the core's owner gives you and put it in a folder of its own.
2. The owner makes a ticket on their machine with `wisp ticket --worker` and sends it to you. It
   works once, for five minutes.
3. In PowerShell, in the folder with `wisp.exe`:

   ```
   .\wisp.exe pair <ticket> --name NAME --as CORE
   ```

   NAME is how your machine shows up for them, for example `anns-laptop`. CORE is the name you
   give their core here, for example `bob`.
4. Start lending the folder:

   ```
   .\wisp.exe worker --core CORE --dir C:\path\to\project
   ```

   It prints a line when it connects, one line for each command or file it handles, and a line
   when the connection drops. It connects again by itself.

`.\wisp.exe cores` lists the cores you paired with. What wisp keeps is in `%APPDATA%\wisp`. The
key file there is protected only by your Windows user account.

## Stopping it

- Press ctrl+c in its window, or close the window. Nothing reaches your machine after that.
- To stop for good, run `.\wisp.exe cores forget CORE`, and ask the owner to remove your device.
  If the owner removes it first, `wisp.exe worker` stops by itself.
