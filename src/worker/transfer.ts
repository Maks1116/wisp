import { join } from "node:path";
import { INBOX, Incoming, ReceiveFailure } from "../files/inbox.ts";
import { listOutgoing, PART_MAX, readPart, SendFailure } from "../files/outbox.ts";
import type { CoreMessage, FileOp, FileProgress } from "../protocol.ts";
import { confine, WorkFailure } from "./paths.ts";

export type Offer = Extract<CoreMessage, { type: "file_offer" }>;

/**
 * What a computer sharing a folder does with files. `decide`: asks the person here, when there is
 * one. `acceptFrom`: computers whose files are taken without asking (`--accept-files`).
 */
export type FileHandlers = {
  decide?(offer: Offer): Promise<boolean>;
  acceptFrom?: string[];
  /** A file on its way to or from this computer, and once it landed or failed. */
  progress?(p: FileProgress): void;
};

/** The file side of one worker connection: what was accepted here, and what is arriving. */
export class WorkerFiles {
  private readonly accepted = new Set<string>();
  private readonly incoming = new Map<string, Incoming>();

  constructor(
    private readonly root: string,
    private readonly handlers: FileHandlers,
    private readonly fullAccess: boolean,
  ) {}

  /** Whether this computer takes the file. Nothing is written for a transfer not accepted here. */
  async offer(o: Offer): Promise<boolean> {
    let yes = false;
    if (o.auto && this.fullAccess) yes = true;
    else if (this.handlers.acceptFrom?.includes(o.from)) yes = true;
    else if (this.handlers.decide) yes = await this.handlers.decide(o).catch(() => false);
    if (yes) this.accepted.add(o.transfer);
    return yes;
  }

  async run(
    op: FileOp,
    cwd: string,
    input: Record<string, unknown>,
  ): Promise<{ ok: boolean; text: string; data?: string }> {
    try {
      return await this.step(op, cwd, input);
    } catch (error) {
      const known = error instanceof WorkFailure || error instanceof SendFailure || error instanceof ReceiveFailure;
      return { ok: false, text: known ? (error as Error).message : `failed: ${(error as Error).message}` };
    }
  }

  private async step(op: FileOp, cwd: string, input: Record<string, unknown>) {
    const transfer = String(input.transfer ?? "");
    switch (op) {
      case "file_list": {
        const base = confine(this.root, cwd, input.path);
        const listing = await listOutgoing(base);
        return { ok: true, text: "", data: JSON.stringify({ ...listing, base }) };
      }
      case "file_read": {
        const base = confine(this.root, this.root, input.base);
        const length = Math.min(Number(input.length) || 0, PART_MAX);
        const bytes = readPart(base, String(input.path ?? ""), Number(input.offset) || 0, length);
        return { ok: true, text: "", data: Buffer.from(bytes).toString("base64") };
      }
      case "file_open": {
        if (!this.accepted.has(transfer)) return { ok: false, text: "this computer did not accept that file" };
        this.accepted.delete(transfer);
        const into = Incoming.start(join(this.root, INBOX), {
          transfer,
          from: String(input.from ?? ""),
          name: String(input.name ?? ""),
          kind: input.kind === "folder" ? "folder" : "file",
          files: Array.isArray(input.files) ? (input.files as { path: string; bytes: number }[]) : [],
          maxBytes: Number(input.maxBytes) || 0,
        });
        this.incoming.set(transfer, into);
        return { ok: true, text: "" };
      }
      case "file_write": {
        const into = this.arriving(transfer);
        const data = Buffer.from(String(input.data ?? ""), "base64");
        into.write(Number(input.index), Number(input.offset), data);
        return { ok: true, text: "" };
      }
      case "file_end": {
        const into = this.arriving(transfer);
        this.incoming.delete(transfer);
        const hashes = Array.isArray(input.hashes) ? input.hashes.map(String) : [];
        return { ok: true, text: await into.end(hashes) };
      }
      case "file_abort": {
        this.incoming.get(transfer)?.abort();
        this.incoming.delete(transfer);
        return { ok: true, text: "" };
      }
    }
  }

  private arriving(transfer: string): Incoming {
    const into = this.incoming.get(transfer);
    if (!into) throw new ReceiveFailure("no file of that transfer is arriving here");
    return into;
  }

  /** The link closed: what was arriving is removed. */
  close(): void {
    for (const into of this.incoming.values()) into.abort();
    this.incoming.clear();
    this.accepted.clear();
  }
}

export const FILE_OPS: readonly FileOp[] = [
  "file_list",
  "file_read",
  "file_open",
  "file_write",
  "file_end",
  "file_abort",
];
