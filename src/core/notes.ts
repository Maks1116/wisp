import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { replaceFile } from "../durable.ts";
import type { GuestNote } from "../protocol.ts";
import { WispError } from "./session.ts";

export const NOTE_MAX = 2000;

type Kept = { general?: string; devices: Record<string, string> };

/** Control characters out, line breaks kept as `\n`, trailing space trimmed. */
export function cleanNote(text: string): string {
  return text
    .split(/\r\n?|\n/)
    .map((line) => line.replace(/[\p{C}\u2028\u2029]/gu, "").trimEnd())
    .join("\n")
    .trim();
}

function versionOf(text: string): string {
  return new Bun.CryptoHasher("sha256").update(text).digest("hex").slice(0, 16);
}

function read(path: string): Kept {
  if (!existsSync(path)) return { devices: {} };
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { general?: unknown; devices?: unknown };
    const devices: Record<string, string> = {};
    if (parsed.devices && typeof parsed.devices === "object") {
      for (const [id, text] of Object.entries(parsed.devices)) if (typeof text === "string") devices[id] = text;
    }
    return { ...(typeof parsed.general === "string" ? { general: parsed.general } : {}), devices };
  } catch {
    return { devices: {} };
  }
}

/** The owner's notes for guests, in `notes.json` in the data folder. */
export class Notes {
  private readonly path: string;
  private kept: Kept;

  constructor(data: string) {
    this.path = join(data, "notes.json");
    this.kept = read(this.path);
  }

  list(): { general?: string; devices: Record<string, string> } {
    return structuredClone(this.kept);
  }

  /** The note a guest device reads: its own, else the general one. */
  forDevice(id: string): GuestNote | undefined {
    const text = this.kept.devices[id] ?? this.kept.general;
    return text === undefined ? undefined : { text, version: versionOf(text) };
  }

  set(device: string | undefined, raw: unknown): void {
    if (typeof raw !== "string") throw new WispError("bad_request", "set_note needs text");
    if (device !== undefined && (typeof device !== "string" || !/^[0-9a-f]{24}$/.test(device))) {
      throw new WispError("bad_request", "device must be a device id");
    }
    const text = cleanNote(raw);
    if (text.length > NOTE_MAX) throw new WispError("bad_request", `a note is at most ${NOTE_MAX} characters`);
    if (device === undefined) {
      if (text) this.kept.general = text;
      else delete this.kept.general;
    } else if (text) {
      this.kept.devices[device] = text;
    } else {
      delete this.kept.devices[device];
    }
    replaceFile(this.path, `${JSON.stringify(this.kept, null, 1)}\n`);
  }
}
