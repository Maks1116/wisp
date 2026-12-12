// Shared by the core and the relay: text from the network on its way into a log.
import { addressKey } from "./gate.ts";
/**
 * Text from the network on its way into the log: one line, printable, short. Anything a peer
 * chose, a device name included, goes through here, so no peer can forge a log line or fill the
 * disk through the log.
 */
export function printable(text: unknown, max = 64): string {
  const flat = String(text).replace(/[\p{C}\u2028\u2029]/gu, "?");
  return flat.length > max ? `${flat.slice(0, max)}...` : flat;
}

/**
 * Text with anything shaped like an email address replaced, for logs and for remote devices when
 * the owner did not allow emails: a backend's error can name the account it ran under.
 */
export function hideEmails(text: string): string {
  return text.replace(/[^\s@<>()[\]"',;:]+@[^\s@<>()[\]"',;:]+\.[^\s@<>()[\]"',;:]+/g, "(an email)");
}

/** A name a person gave a device: control and format characters removed, trimmed, at most 64. Undefined when nothing is left. */
export function cleanName(text: unknown): string | undefined {
  if (typeof text !== "string") return undefined;
  const name = text.replace(/[\p{C}\u2028\u2029]/gu, "").trim().slice(0, 64).trim();
  return name || undefined;
}

/**
 * Logs refusals of strangers, at most `perMinute` from one address, then one line saying the rest
 * are not logged. Counts are kept only for addresses seen in the last minute, at most 1024 of them.
 */
export class Refusals {
  private readonly seen = new Map<string, { since: number; count: number }>();

  constructor(
    private readonly note: (line: string) => void,
    private readonly perMinute = 5,
  ) {}

  log(address: string, line: string) {
    const now = Date.now();
    for (const [key, entry] of this.seen) if (entry.since < now - 60_000) this.seen.delete(key);
    // By network, as the connection limits count: an IPv6 /64 is one source.
    address = addressKey(address);
    let entry = this.seen.get(address);
    if (!entry) {
      if (this.seen.size >= 1024) return;
      entry = { since: now, count: 0 };
      this.seen.set(address, entry);
    }
    entry.count++;
    if (entry.count <= this.perMinute) this.note(line);
    else if (entry.count === this.perMinute + 1) this.note(`remote: more refusals from ${printable(address)} this minute are not logged`);
  }
}
