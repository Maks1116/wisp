import { addressKey } from "./gate.ts";

/** Anything a peer chose goes through here before a log, so no peer can forge a log line or fill the disk. */
export function printable(text: unknown, max = 64): string {
  const flat = String(text).replace(/[\p{C}\u2028\u2029]/gu, "?");
  return flat.length > max ? `${flat.slice(0, max)}...` : flat;
}

/** For logs and remote devices: a backend's error can name the account it ran under. */
export function hideEmails(text: string): string {
  return text.replace(/[^\s@<>()[\]"',;:]+@[^\s@<>()[\]"',;:]+\.[^\s@<>()[\]"',;:]+/g, "(an email)");
}

/** Undefined when nothing is left. */
export function cleanName(text: unknown): string | undefined {
  if (typeof text !== "string") return undefined;
  const name = text
    .replace(/[\p{C}\u2028\u2029]/gu, "")
    .trim()
    .slice(0, 64)
    .trim();
  return name || undefined;
}

/** Logs refusals of strangers, at most `perMinute` from one network, for at most 1024 networks a minute. */
export class Refusals {
  private readonly seen = new Map<string, { since: number; count: number }>();

  constructor(
    private readonly note: (line: string) => void,
    private readonly perMinute = 5,
  ) {}

  log(address: string, line: string) {
    const now = Date.now();
    for (const [key, entry] of this.seen) {
      if (entry.since < now - 60_000) this.seen.delete(key);
    }
    address = addressKey(address);
    let entry = this.seen.get(address);
    if (!entry) {
      if (this.seen.size >= 1024) return;
      entry = { since: now, count: 0 };
      this.seen.set(address, entry);
    }
    entry.count++;
    if (entry.count <= this.perMinute) {
      this.note(line);
    } else if (entry.count === this.perMinute + 1) {
      this.note(`remote: more refusals from ${printable(address)} this minute are not logged`);
    }
  }
}
