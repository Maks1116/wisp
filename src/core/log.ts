import { closeSync, ftruncateSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import type { Event } from "../protocol.ts";

export type Log = {
  events: Event[];
  append(event: Event): void;
  close(): void;
};

/** Opens or creates a session log, cutting off a torn last line. */
export function openLog(path: string): Log {
  const fd = openSync(path, "a+", 0o600);
  const bytes = readFileSync(path);
  const events: Event[] = [];
  let start = 0;
  while (start < bytes.length) {
    const end = bytes.indexOf(10, start);
    const line = bytes.subarray(start, end === -1 ? bytes.length : end).toString("utf8");
    let event: Event | undefined;
    try {
      event = JSON.parse(line);
    } catch {}
    const last = end === -1 || end === bytes.length - 1;
    if (end === -1 || event === undefined) {
      if (!last) throw new Error(`${path}: line ${events.length + 1} is not valid JSON`);
      ftruncateSync(fd, start);
      break;
    }
    if (event.seq !== events.length) throw new Error(`${path}: expected seq ${events.length}, found ${event.seq}`);
    events.push(event);
    start = end + 1;
  }
  return {
    events,
    append(event) {
      const line = Buffer.from(JSON.stringify(event) + "\n");
      for (let done = 0; done < line.length; ) done += writeSync(fd, line, done);
      events.push(event);
    },
    close() {
      closeSync(fd);
    },
  };
}

export function ensureDir(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
}
