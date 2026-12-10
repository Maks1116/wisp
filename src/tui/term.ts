import { writeSync } from "node:fs";
import { QUERY } from "./kitty.ts";

const CSI = "\x1b[";

/** Alternate screen, hidden cursor, no autowrap, bracketed paste, SGR mouse. Then the queries, DA1 last. */
export const ENTER = `${CSI}?1049h${CSI}?25l${CSI}?7l${CSI}?2004h${CSI}?1000h${CSI}?1006h${CSI}?u${QUERY}${CSI}16t${CSI}c`;
export const PUSH_KEYS = `${CSI}>1u`;
export const POP_KEYS = `${CSI}<u`;
export const LEAVE = `${CSI}?1006l${CSI}?1000l${CSI}?2004l${CSI}?7h${CSI}0m${CSI}?25h${CSI}?1049l`;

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
  if (stdin.isTTY) stdin.setRawMode(true);
  write(ENTER);

  function leave() {
    if (left) return;
    left = true;
    write((pushed ? POP_KEYS : "") + extra() + LEAVE);
    if (stdin.isTTY) stdin.setRawMode(false);
  }

  const signals = { SIGTERM: 15, SIGHUP: 1, SIGINT: 2, SIGQUIT: 3 } as const;
  for (const [signal, n] of Object.entries(signals))
    process.on(signal, () => {
      leave();
      process.exit(128 + n);
    });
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
  };
}
