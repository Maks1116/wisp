import type { WorkTool } from "../protocol.ts";
import { edit, read, write } from "./files.ts";
import { capped, confine, WorkFailure } from "./paths.ts";
import { glob, grep } from "./search.ts";

/** How long a command may run when it names no timeout, and at most. */
const RUN_MS = 120_000;
const RUN_MAX_MS = 600_000;

/** The shell a command runs in: the user's own on Unix, cmd.exe on Windows. */
export function shellFor(command: string, platform = process.platform, env = process.env): string[] {
  if (platform === "win32") return [env.ComSpec || "cmd.exe", "/d", "/s", "/c", command];
  return [env.SHELL || "/bin/sh", "-c", command];
}

/**
 * Runs `command` in the session's folder. It cannot be confined: a command reaches whatever the
 * user who started the worker can. Its output, both streams, is cut to size.
 */
export async function run(at: { root: string; cwd: string }, input: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
  if (typeof input.command !== "string" || input.command.trim() === "") throw new WorkFailure("a command is needed");
  const t = input.timeout;
  if (t !== undefined && (typeof t !== "number" || !Number.isFinite(t) || t <= 0)) throw new WorkFailure("timeout is a number of milliseconds");
  const ms = Math.min(typeof t === "number" ? t : RUN_MS, RUN_MAX_MS);
  const cwd = confine(at.root, at.cwd, ".");
  // A group of its own on Unix, so a timeout ends what the command started too, not the shell alone.
  const group = process.platform !== "win32";
  const proc = Bun.spawn(shellFor(input.command), { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", detached: group });
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    try {
      if (group) process.kill(-proc.pid, "SIGKILL");
      else proc.kill("SIGKILL");
    } catch {
      proc.kill("SIGKILL");
    }
  }, ms);
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  clearTimeout(timer);
  const parts = [out.trimEnd(), err.trimEnd() && `[stderr]\n${err.trimEnd()}`].filter(Boolean);
  if (late) parts.push(`[stopped after ${ms} ms]`);
  else if (code !== 0) parts.push(`[exit code ${code}]`);
  return { ok: !late && code === 0, text: capped(parts.join("\n") || "(no output)") };
}

/**
 * Runs one tool for the core in `cwd`, which must be inside `root`, as every path the tool touches.
 * Any failure becomes text: nothing a call asks for can stop the worker.
 */
export async function runTool(root: string, cwd: string, tool: WorkTool, input: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
  try {
    const at = { root, cwd: confine(root, root, typeof cwd === "string" ? cwd : "") };
    const given = input && typeof input === "object" ? input : {};
    switch (tool) {
      case "read":
        return { ok: true, text: read(at, given) };
      case "write":
        return { ok: true, text: write(at, given) };
      case "edit":
        return { ok: true, text: edit(at, given) };
      case "glob":
        return { ok: true, text: await glob(at, given) };
      case "grep":
        return { ok: true, text: await grep(at, given) };
      case "run":
        return await run(at, given);
      default:
        return { ok: false, text: `this worker has no tool ${String(tool).slice(0, 40)}` };
    }
  } catch (error) {
    if (error instanceof WorkFailure) return { ok: false, text: error.message };
    return { ok: false, text: capped(`the tool failed: ${error instanceof Error ? error.message : String(error)}`, 2000) };
  }
}
