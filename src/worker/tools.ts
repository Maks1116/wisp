import type { WorkChange, WorkTool } from "../protocol.ts";
import { edit, read, write } from "./files.ts";
import { capped, confine, OUTPUT_MAX, WorkFailure } from "./paths.ts";
import { glob, grep } from "./search.ts";

/** How long a command may run when it names no timeout, and at most. */
const RUN_MS = 120_000;
const RUN_MAX_MS = 600_000;

export type ToolResult = { ok: boolean; text: string; change?: WorkChange };

/** The shell a command runs in, by name for the model: the user's own on Unix, PowerShell on Windows. */
export function shellName(platform = process.platform, which: (cmd: string) => string | null = Bun.which): string {
  if (platform === "win32") return which("pwsh") ? "PowerShell 7 (pwsh)" : "Windows PowerShell";
  return "a POSIX shell (sh)";
}

/**
 * The command line that runs `command`: on Windows `pwsh` when it is installed, else
 * `powershell.exe`, without profile or prompts and with UTF-8 output. Elsewhere the user's shell.
 */
export function shellFor(command: string, platform = process.platform, env: Record<string, string | undefined> = process.env, which: (cmd: string) => string | null = Bun.which): string[] {
  if (platform === "win32") {
    const exe = which("pwsh") ? "pwsh" : "powershell.exe";
    return [exe, "-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${command}`];
  }
  return [env.SHELL || "/bin/sh", "-c", command];
}

/** Ends a command and every process it started: its process group on Unix, `taskkill /T /F` on Windows. */
export function killTree(pid: number, platform = process.platform, spawn: (cmd: string[]) => unknown = (cmd) => Bun.spawn(cmd, { stdout: "ignore", stderr: "ignore" })) {
  if (platform === "win32") return void spawn(["taskkill", "/T", "/F", "/PID", String(pid)]);
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
}

/** Reads a stream to its end, keeping at most `max` characters and counting the bytes let go. */
export async function kept(stream: ReadableStream<Uint8Array>, max = OUTPUT_MAX): Promise<{ text: string; dropped: number }> {
  const decoder = new TextDecoder();
  let text = "";
  let dropped = 0;
  for await (const chunk of stream) {
    if (text.length >= max) {
      dropped += chunk.byteLength;
      continue;
    }
    text += decoder.decode(chunk, { stream: true });
    if (text.length > max) {
      dropped += new TextEncoder().encode(text.slice(max)).byteLength;
      text = text.slice(0, max);
    }
  }
  return { text, dropped };
}

/**
 * Runs `command` in the session's folder. It cannot be confined: a command reaches whatever the
 * user who started the worker can. Output is kept to size as it comes, the rest counted and let go.
 */
export async function run(at: { root: string; cwd: string }, input: Record<string, unknown>): Promise<ToolResult> {
  if (typeof input.command !== "string" || input.command.trim() === "") throw new WorkFailure("a command is needed");
  const t = input.timeout;
  if (t !== undefined && (typeof t !== "number" || !Number.isFinite(t) || t <= 0)) throw new WorkFailure("timeout is a number of milliseconds");
  const ms = Math.min(typeof t === "number" ? t : RUN_MS, RUN_MAX_MS);
  const cwd = confine(at.root, at.cwd, ".");
  // A group of its own on Unix, so a timeout ends what the command started too.
  const proc = Bun.spawn(shellFor(input.command), { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", detached: process.platform !== "win32", windowsHide: true });
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    killTree(proc.pid);
  }, ms);
  const [out, err, code] = await Promise.all([kept(proc.stdout, OUTPUT_MAX - 12_000), kept(proc.stderr, 10_000), proc.exited]);
  clearTimeout(timer);
  const more = (s: { dropped: number }) => (s.dropped ? `\n[${s.dropped} more bytes not kept]` : "");
  const parts = [out.text.trimEnd() + more(out), err.text.trimEnd() && `[stderr]\n${err.text.trimEnd()}${more(err)}`].filter((p) => p.trim());
  if (late) parts.push(`[stopped after ${ms} ms]`);
  else if (code !== 0) parts.push(`[exit code ${code}]`);
  return { ok: !late && code === 0, text: capped(parts.join("\n") || "(no output)") };
}

/**
 * Runs one tool for the core in `cwd`, which must be inside `root`, as every path the tool touches.
 * Any failure becomes text: nothing a call asks for can stop the worker.
 */
export async function runTool(root: string, cwd: string, tool: WorkTool, input: Record<string, unknown>): Promise<ToolResult> {
  try {
    const at = { root, cwd: confine(root, root, typeof cwd === "string" ? cwd : "") };
    const given = input && typeof input === "object" ? input : {};
    switch (tool) {
      case "read":
        return { ok: true, ...read(at, given) };
      case "write":
        return { ok: true, ...write(at, given) };
      case "edit":
        return { ok: true, ...edit(at, given) };
      case "glob":
        return { ok: true, text: await glob(at, given) };
      case "grep":
        return { ok: true, text: await grep(at, given) };
      case "run":
        return await run(at, given);
      default:
        return { ok: false, text: `this computer has no tool ${String(tool).slice(0, 40)}` };
    }
  } catch (error) {
    if (error instanceof WorkFailure) return { ok: false, text: error.message };
    return { ok: false, text: capped(`the tool failed: ${error instanceof Error ? error.message : String(error)}`, 2000) };
  }
}
