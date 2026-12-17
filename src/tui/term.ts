import { writeSync } from "node:fs";
import { vtInput } from "./console-win.ts";
import { QUERY } from "./kitty.ts";
import { endSignals } from "./platform.ts";

const CSI = "\x1b[";

/** Alternate screen, hidden cursor, no autowrap, bracketed paste, SGR mouse with drags. Then the queries, DA1 last. */
export const ENTER = `${CSI}?1049h${CSI}?25l${CSI}?7l${CSI}?2004h${CSI}?1002h${CSI}?1006h${CSI}?u${QUERY}${CSI}16t${CSI}c`;
export const PUSH_KEYS = `${CSI}>1u`;
export const POP_KEYS = `${CSI}<u`;
export const LEAVE = `${CSI}?1006l${CSI}?1002l${CSI}?2004l${CSI}?7h${CSI}0m${CSI}?25h${CSI}?1049l`;
/** ENTER without the queries, for coming back: their answers are known. */
export const RETURN = `${CSI}?1049h${CSI}?25l${CSI}?7l${CSI}?2004h${CSI}?1002h${CSI}?1006h`;

/** Giving the terminal back: keyboard flags popped, images deleted, then every mode undone. */
export function suspendBytes(pushed: boolean, images: string): string {
  return (pushed ? POP_KEYS : "") + images + LEAVE;
}

/** Taking it again: every mode redone, keyboard flags pushed again. The next frame repaints and resends images. */
export function resumeBytes(pushed: boolean): string {
  return RETURN + (pushed ? PUSH_KEYS : "");
}

/** Puts text on the system clipboard through the terminal (OSC 52). */
export function osc52(text: string): string {
  return `\x1b]52;c;${Buffer.from(text).toString("base64")}\x07`;
}

export type Terminal = {
  write(data: string): void;
  /** Called once the terminal answered the keyboard query. */
  pushKeys(): void;
  /** Sequences to send on leaving, before the screen is restored (deleting images). */
  onLeave(extra: () => string): void;
  leave(): void;
  /** Hands the terminal to another program, or the shell on ctrl+z, until `resume`. */
  suspend(): void;
  resume(): void;
};

/** Writes all of it before returning, so nothing queued can land after the screen is restored. */
export function write(data: string) {
  let bytes = Buffer.from(data);
  while (bytes.length) {
    try {
      bytes = bytes.subarray(writeSync(1, bytes));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EAGAIN") return;
    }
  }
}

/** Takes over the terminal and gives it back however the process ends. */
export function enterTerminal(): Terminal {
  let left = false;
  let pushed = false;
  let extra = () => "";
  const stdin = process.stdin;
  if (stdin.isTTY) {
    stdin.setRawMode(true);
    void vtInput();
  }
  write(ENTER);

  let away = false;
  function leave() {
    if (left) return;
    left = true;
    if (!away) write(suspendBytes(pushed, extra()));
    if (stdin.isTTY) stdin.setRawMode(false);
  }

  for (const [signal, n] of Object.entries(endSignals())) {
    process.on(signal, () => {
      if (away && (signal === "SIGINT" || signal === "SIGQUIT")) return;
      leave();
      process.exit(128 + n);
    });
  }
  process.on("exit", leave);
  process.on("uncaughtException", (error) => {
    leave();
    process.stderr.write(`wisp: ${error.stack ?? error}\n`);
    process.exit(1);
  });
  process.on("unhandledRejection", (error) => {
    leave();
    process.stderr.write(`wisp: ${(error as Error)?.stack ?? error}\n`);
    process.exit(1);
  });

  return {
    write,
    pushKeys() {
      if (pushed || left) return;
      pushed = true;
      write(PUSH_KEYS);
    },
    onLeave(fn) {
      extra = fn;
    },
    leave,
    suspend() {
      if (away || left) return;
      away = true;
      write(suspendBytes(pushed, extra()));
      if (stdin.isTTY) stdin.setRawMode(false);
      stdin.pause();
    },
    resume() {
      if (!away || left) return;
      away = false;
      if (stdin.isTTY) {
        stdin.setRawMode(true);
        void vtInput();
      }
      stdin.resume();
      write(resumeBytes(pushed));
    },
  };
}
