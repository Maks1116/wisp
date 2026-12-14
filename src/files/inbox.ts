import {
  chmodSync,
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { freeName, safeName, taken } from "./names.ts";
import { hashOf } from "./outbox.ts";

/** The folder a computer sharing a folder keeps arrivals in, inside that folder. */
export const INBOX = "wisp-inbox";

/** What a receiving computer was offered and accepted. `files[].path` is relative with `/`. */
export type Offered = {
  transfer: string;
  from: string;
  name: string;
  kind: "file" | "folder";
  files: { path: string; bytes: number }[];
  maxBytes: number;
};

/** Why a file could not be received. Its message is what the sending agent reads. */
export class ReceiveFailure extends Error {}

/** A folder made here or found as a real folder, never a link or a file. */
function folderAt(path: string): void {
  try {
    mkdirSync(path, { mode: 0o755 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw new ReceiveFailure(`${path} cannot be made`);
  }
  const st = lstatSync(path);
  if (st.isSymbolicLink() || !st.isDirectory())
    throw new ReceiveFailure(`${path} is not a plain folder: nothing is written there`);
}

const PART = /^\.wisp-[A-Za-z0-9-]+\.part$/;

/**
 * One file or folder arriving in `<inbox>/<sender>/`. It is written under a temporary name in that
 * folder and renamed when every file's check matched, to a name nothing has, so nothing is ever
 * overwritten. A file is opened only as new, so no link is followed, and none is made executable.
 */
export class Incoming {
  private fd: number | undefined;
  private open = -1;
  private readonly written: number[];
  private finished = false;

  private constructor(
    private readonly o: Offered,
    private readonly dir: string,
    private readonly temp: string,
    private readonly targets: string[],
  ) {
    this.written = targets.map(() => 0);
  }

  static start(inbox: string, o: Offered): Incoming {
    const total = o.files.reduce((n, f) => n + f.bytes, 0);
    if (total > o.maxBytes) throw new ReceiveFailure(`it is larger than this computer takes (${o.maxBytes} bytes)`);
    if (o.kind === "file" && o.files.length !== 1) throw new ReceiveFailure("a file is sent as one");
    for (const f of o.files) {
      if (!Number.isSafeInteger(f.bytes) || f.bytes < 0) throw new ReceiveFailure("a size is not a number of bytes");
    }
    if (!/^[A-Za-z0-9-]{8,64}$/.test(o.transfer))
      throw new ReceiveFailure("a transfer id is letters, digits and dashes");
    folderAt(inbox);
    const dir = join(inbox, safeName(o.from, "computer"));
    folderAt(dir);
    // One transfer per pair at a time: what a dropped one left in this sender's folder is stale.
    for (const name of readdirSync(dir)) if (PART.test(name)) rmSync(join(dir, name), { recursive: true, force: true });
    const temp = join(dir, `.wisp-${o.transfer.slice(0, 36)}.part`);
    if (o.kind === "file") {
      closeSync(openSync(temp, "wx", 0o600));
      return new Incoming(o, dir, temp, [temp]);
    }
    mkdirSync(temp, { mode: 0o700 });
    const targets: string[] = [];
    try {
      for (const f of o.files) {
        const parts = f.path.split("/").filter((p) => p !== "");
        if (!parts.length) throw new ReceiveFailure("a file in a folder needs a name");
        let at = temp;
        for (const part of parts.slice(0, -1)) {
          at = join(at, safeName(part, "folder"));
          folderAt(at);
        }
        // Two names that become the same once made safe each get one.
        const file = join(at, freeName(at, safeName(parts.at(-1)!)));
        closeSync(openSync(file, "wx", 0o644));
        targets.push(file);
      }
    } catch (error) {
      rmSync(temp, { recursive: true, force: true });
      throw error instanceof ReceiveFailure ? error : new ReceiveFailure(String((error as Error).message));
    }
    return new Incoming(o, dir, temp, targets);
  }

  /** Bytes of file `index` at `offset`, which must follow what came before. */
  write(index: number, offset: number, data: Uint8Array): void {
    const target = this.targets[index];
    const offered = this.o.files[index];
    if (this.finished || target === undefined || offered === undefined)
      throw new ReceiveFailure("no such file in this transfer");
    if (offset !== this.written[index]) throw new ReceiveFailure("a part came out of order");
    if (offset + data.length > offered.bytes) throw new ReceiveFailure("more bytes came than were offered");
    if (this.open !== index) {
      this.closeOpen();
      this.fd = openSync(target, "r+");
      this.open = index;
    }
    let done = 0;
    while (done < data.length) done += writeSync(this.fd!, data, done, data.length - done, offset + done);
    this.written[index] = offset + data.length;
  }

  /** Checks each file against its SHA-256 and gives the entry its final name. Returns its path. */
  async end(hashes: string[]): Promise<string> {
    this.closeOpen();
    try {
      for (const [i, f] of this.o.files.entries()) {
        if (this.written[i] !== f.bytes) throw new ReceiveFailure(`${f.path || this.o.name} came short`);
        if ((await hashOf(this.targets[i]!)) !== hashes[i]) {
          throw new ReceiveFailure(`${f.path || this.o.name} did not arrive intact: its SHA-256 does not match`);
        }
      }
      const final = join(this.dir, freeName(this.dir, safeName(this.o.name)));
      if (taken(final)) throw new ReceiveFailure("its name was taken while it arrived");
      renameSync(this.temp, final);
      chmodSync(final, this.o.kind === "file" ? 0o644 : 0o755);
      this.finished = true;
      return final;
    } catch (error) {
      this.abort();
      throw error instanceof ReceiveFailure ? error : new ReceiveFailure(String((error as Error).message));
    }
  }

  /** Removes what arrived so far. */
  abort(): void {
    this.closeOpen();
    this.finished = true;
    rmSync(this.temp, { recursive: true, force: true });
  }

  private closeOpen() {
    if (this.fd !== undefined) closeSync(this.fd);
    this.fd = undefined;
    this.open = -1;
  }
}
