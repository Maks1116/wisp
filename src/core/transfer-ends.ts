import { homedir } from "node:os";
import { join, relative, sep } from "node:path";
import { Incoming, type Offered } from "../files/inbox.ts";
import { readPart } from "../files/outbox.ts";
import type { FileListing, FileOp } from "../protocol.ts";
import type { WorkResult } from "./workers.ts";

/** Where a file is read from: the core's machine, or a worker through `file_read`. */
export type Source = { read(rel: string, offset: number, length: number): Promise<Uint8Array> };

/** Where it is written: the core's inbox, or a worker's through `file_open` and the rest. */
export type Sink = {
  open(o: Offered): Promise<void>;
  write(index: number, offset: number, data: Uint8Array): Promise<void>;
  /** The path it landed at, as that computer names it. */
  end(hashes: string[]): Promise<string>;
  abort(): Promise<void>;
};

export type Call = (op: FileOp, input: Record<string, unknown>) => Promise<WorkResult>;

/** A step a worker refused or could not do. Its message is what the agent reads. */
export class StepFailure extends Error {}

const must = async (done: Promise<WorkResult>): Promise<WorkResult> => {
  const r = await done;
  if (!r.ok) throw new StepFailure(r.text);
  return r;
};

export function localSource(base: string): Source {
  return { read: async (rel, offset, length) => readPart(base, rel, offset, length) };
}

export function workerSource(call: Call, base: string): Source {
  return {
    async read(rel, offset, length) {
      const r = await must(call("file_read", { base, path: rel, offset, length }));
      return Buffer.from(r.data ?? "", "base64");
    },
  };
}

/** The core's own inbox. A path under the home folder is said from `~`, so no user name goes with it. */
export function localSink(inbox: string): Sink {
  let into: Incoming | undefined;
  return {
    async open(o) {
      into = Incoming.start(inbox, o);
    },
    async write(index, offset, data) {
      into!.write(index, offset, data);
    },
    async end(hashes) {
      const path = await into!.end(hashes);
      into = undefined;
      return homeShown(path);
    },
    async abort() {
      into?.abort();
      into = undefined;
    },
  };
}

export function homeShown(path: string, home = homedir()): string {
  const rel = relative(home, path);
  return rel && !rel.startsWith("..") && !rel.startsWith(sep) ? join("~", rel) : path;
}

export function workerSink(call: Call, transfer: string): Sink {
  return {
    async open(o) {
      await must(call("file_open", { ...o }));
    },
    async write(index, offset, data) {
      await must(call("file_write", { transfer, index, offset, data: Buffer.from(data).toString("base64") }));
    },
    async end(hashes) {
      return (await must(call("file_end", { transfer, hashes }))).text;
    },
    async abort() {
      await call("file_abort", { transfer });
    },
  };
}

/** A listing a worker sent back, checked before anything is trusted of it. */
export function listingOf(data: string | undefined): (FileListing & { base: string }) | undefined {
  try {
    const l = JSON.parse(data ?? "") as FileListing & { base: string };
    const fine =
      typeof l.name === "string" &&
      typeof l.base === "string" &&
      (l.kind === "file" || l.kind === "folder") &&
      Array.isArray(l.files) &&
      l.files.every(
        (f) =>
          typeof f.path === "string" &&
          Number.isSafeInteger(f.bytes) &&
          f.bytes >= 0 &&
          typeof f.sha256 === "string" &&
          /^[0-9a-f]{64}$/.test(f.sha256),
      ) &&
      Number.isSafeInteger(l.skipped);
    if (!fine) return undefined;
    return { ...l, bytes: l.files.reduce((n, f) => n + f.bytes, 0) };
  } catch {
    return undefined;
  }
}
