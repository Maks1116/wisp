import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { ReceiveFailure } from "../files/inbox.ts";
import { sizeText } from "../files/names.ts";
import { listOutgoing, PART_MAX, SendFailure } from "../files/outbox.ts";
import type { CallId, CoreMessage, FileListing, FileProgress, Request, Result, SessionId } from "../protocol.ts";
import { printable } from "../wire/text.ts";
import type { FilesConfig } from "./config.ts";
import type { PreparedFetch, PreparedSend, SessionFiles } from "./driver.ts";
import type { Peer } from "./peer.ts";
import { type Session, WispError } from "./session.ts";
import {
  type Call,
  listingOf,
  localSink,
  localSource,
  type Sink,
  type Source,
  StepFailure,
  workerSink,
  workerSource,
} from "./transfer-ends.ts";
import type { Workers } from "./workers.ts";

/**
 * The computer a send starts on: the core's machine without `device`. `guest`: a guest's. No
 * `session` for one a person typed (`send_file`, kb/send-command.md).
 */
export type SendFrom = { session?: SessionId; cwd: string; device?: string; guest: boolean };

/** A computer files can go to. `person`: "owner", or the device of the guest it belongs to. */
type Computer = { name: string; os: string; device?: string; root?: string; person: string; online: boolean };

type Listing = FileListing & { base: string };

/** How long an offer waits for someone at the receiving computer. */
export const OFFER_MS = 120_000;
export const DEFAULT_MAX_BYTES = 500 * 1024 * 1024;
const PROGRESS_MS = 250;

export type TransfersAround = {
  /** The core machine's name, as its welcome gives it. */
  machine: string;
  workers: Workers;
  reachOf(device: string): "all" | "own";
  files(): FilesConfig;
  /** `owner`: the guest's device a transfer involves, the only guest that hears of it. */
  broadcast(message: CoreMessage, owner?: string): void;
  sessions: Map<SessionId, Session>;
  note(line: string): void;
  offerMs?: number;
};

/**
 * `to`: the computer that answers, the receiving one for an offer and the holding one for a fetch.
 * `settle`: true yes, false refused by a person, text for any other end.
 */
type Waiting = { to: Computer; told: Set<Peer>; settle(answer: boolean | string): void };

/** A send, or a fetch (`fetched`) a session asked for and the holder allowed. */
type Job = {
  from: SendFrom;
  sender: Computer;
  target: Computer;
  listing: Listing;
  note?: string;
  fetched?: boolean;
};

/**
 * Files sent between computers through the core, which keeps nothing of them beyond a part or two
 * in flight (kb/file-transfers.md). One transfer per pair of computers at a time.
 */
export class Transfers {
  private readonly waiting = new Map<string, Waiting>();
  private readonly watchers = new Set<Peer>();
  private readonly queues = new Map<string, Promise<void>>();

  constructor(private readonly around: TransfersAround) {}

  /** What a session on `from` gets for its agent's tools. */
  forSession(from: SendFrom): SessionFiles {
    return {
      computers: () => this.computersText(from),
      prepare: (input) => this.prepare(from, input),
      prepareFetch: (input) => this.prepareFetch(from, input),
    };
  }

  /** The computers a session on `from` may send to. A guest's sees only its own and the owner's. */
  computers(from: SendFrom): (Computer & { here: boolean })[] {
    const { workers, reachOf, machine } = this.around;
    const person = (device: string) => (reachOf(device) === "own" ? device : "owner");
    const all: Computer[] = [{ name: machine, os: process.platform, person: "owner", online: true }];
    for (const w of workers.list()) {
      all.push({ name: w.name, os: w.os, device: w.device, root: w.root, person: person(w.device), online: true });
    }
    for (const w of workers.awayList()) {
      if (all.some((c) => c.device === w.device)) continue;
      all.push({ name: w.name, os: w.os, device: w.device, root: w.root, person: person(w.device), online: false });
    }
    const seen = from.guest ? all.filter((c) => !c.device || c.device === from.device) : all;
    return seen.map((c) => ({ ...c, here: c.device === from.device }));
  }

  computersText(from: SendFrom): string {
    const mine = from.guest ? from.device : "owner";
    const lines = this.computers(from).map((c) => {
      const state = c.online ? "online" : "away";
      if (c.here) return `${c.name}: this session's own computer`;
      if (from.guest) return `${c.name}: ${state}, the owner's computer: they accept each file`;
      const os = OS_NAMES[c.os] ?? c.os;
      const whose = c.person === mine ? "" : ", someone else's: they accept each file";
      return `${c.name}: ${os}, ${state}${c.device ? "" : ", runs the agent"}${whose}`;
    });
    return ["Computers this session can send files to, by name:", ...lines].join("\n");
  }

  async prepare(
    from: SendFrom,
    input: { path?: unknown; to?: unknown; note?: unknown },
  ): Promise<PreparedSend | { refused: string }> {
    const job = await this.sendJob(from, input);
    if ("refused" in job) return job;
    const { sender, target, listing } = job;
    return {
      title: `send ${listing.name} to ${target.name}   ${sizeText(listing.bytes)}`,
      asks: sender.person !== target.person,
      run: (call, signal) => this.run(job, call, signal),
    };
  }

  /**
   * A send a person typed: no question at the sending end, the receiver asked as for any file. It
   * runs on after the answer, which names the transfer its `file_progress` follows.
   */
  async sendNow(from: SendFrom, input: { path?: unknown; to?: unknown }): Promise<{ transfer: string; name: string }> {
    const job = await this.sendJob(from, input);
    if ("refused" in job) throw new WispError("bad_request", job.refused);
    const id = crypto.randomUUID();
    void this.run(job, undefined, undefined, id);
    return { transfer: id, name: job.listing.name };
  }

  private async sendJob(
    from: SendFrom,
    input: { path?: unknown; to?: unknown; note?: unknown },
  ): Promise<Job | { refused: string }> {
    const { path, to } = input;
    if (typeof path !== "string" || path === "") return { refused: "path is the file or folder to send." };
    if (typeof to !== "string" || to === "")
      return { refused: "to is the name of a computer. The computers tool lists them." };
    const all = this.computers(from);
    const target = all.find((c) => c.name === to);
    const sender = all.find((c) => c.here);
    if (!target || !sender) {
      return {
        refused: `No computer named ${printable(to, 80)} can take files from this session. The computers tool lists those that can.`,
      };
    }
    if (target.here) return { refused: `${to} is this session's own computer: the file is already there.` };
    if (!target.online) return { refused: `${to} is away now. Try again once it is back.` };
    const listing = await this.list(sender, from.cwd, path);
    if ("refused" in listing) return listing;
    const big = this.tooBig(listing);
    if (big) return big;
    const note = typeof input.note === "string" ? printable(input.note, 200) : undefined;
    return { from, sender, target, listing, ...(note ? { note } : {}) };
  }

  /**
   * A file of another computer for this session's (kb/file-fetch.md). The person at the holding
   * computer sees the path and allows it, each time. Nobody there means no.
   */
  async prepareFetch(
    from: SendFrom,
    input: { from?: unknown; path?: unknown; note?: unknown },
  ): Promise<PreparedFetch | { refused: string }> {
    const { path } = input;
    if (typeof path !== "string" || path === "") return { refused: "path is the file or folder to fetch." };
    if (typeof input.from !== "string" || input.from === "")
      return { refused: "from is the name of a computer. The computers tool lists them." };
    const all = this.computers(from);
    const holder = all.find((c) => c.name === input.from);
    const here = all.find((c) => c.here);
    if (!holder || !here) {
      return {
        refused: `No computer named ${printable(input.from, 80)} can give files to this session. The computers tool lists those that can.`,
      };
    }
    if (holder.here) return { refused: `${holder.name} is this session's own computer: read the file there.` };
    if (!holder.online) return { refused: `${holder.name} is away now. Try again once it is back.` };
    if (!holder.device && !isAbsolute(path) && !path.startsWith("~")) {
      return { refused: `Give the whole path on ${holder.name}, from / or ~.` };
    }
    const note = typeof input.note === "string" ? printable(input.note, 200) : undefined;
    return {
      title: `fetch ${printable(path, 200)} from ${holder.name}`,
      run: async (call, signal) => {
        const allowed = await this.askHolder(holder, here, path, note, signal);
        if (allowed !== true) {
          return { ok: false, text: allowed === false ? `${holder.name} refused ${printable(path, 200)}.` : allowed };
        }
        const where = holder.device ? holder.root! : homedir();
        const asked = holder.device ? path : path.replace(/^~(?=$|[\\/])/, homedir());
        const listing = await this.list(holder, where, asked);
        if ("refused" in listing) return { ok: false, text: listing.refused };
        const big = this.tooBig(listing);
        if (big) return { ok: false, text: big.refused };
        const job: Job = { from, sender: holder, target: here, listing, fetched: true, ...(note ? { note } : {}) };
        return this.run(job, call, signal);
      },
    };
  }

  private tooBig(listing: Listing): { refused: string } | undefined {
    const max = this.around.files().maxBytes ?? DEFAULT_MAX_BYTES;
    if (listing.bytes > max) {
      return {
        refused: `${listing.name} is ${sizeText(listing.bytes)}, more than the ${sizeText(max)} this core passes on.`,
      };
    }
    if (!listing.files.length) return { refused: `${listing.name} holds no files to send.` };
    return undefined;
  }

  /** What `path` on `on` holds. A worker confines it to the folders it lends. */
  private async list(on: Computer, cwd: string, path: string): Promise<Listing | { refused: string }> {
    if (!on.device) {
      try {
        const real = realpathSync(isAbsolute(path) ? path : resolve(cwd, path));
        return { ...(await listOutgoing(real)), base: real };
      } catch (error) {
        if (error instanceof SendFailure) return { refused: error.message };
        return { refused: `${path} does not exist` };
      }
    }
    const r = await this.around.workers.call(on.device, cwd, "file_list", { path });
    if (!r.ok) return { refused: r.text };
    return listingOf(r.data) ?? { refused: "the computer sent back a listing that makes no sense" };
  }

  /** Asks the person at `holder` whether `here` may have `path`. Never asked of nobody. */
  private askHolder(
    holder: Computer,
    here: Computer,
    path: string,
    note: string | undefined,
    signal?: AbortSignal,
  ): Promise<boolean | string> {
    let peers: Peer[];
    if (!holder.device) {
      peers = [...this.watchers];
      if (!peers.length) return Promise.resolve(`Nobody is at ${holder.name} to allow it, so nothing is fetched.`);
    } else {
      const peer = this.around.workers.peerOf(holder.device);
      if (!peer) return Promise.resolve(`${holder.name} is away now. Try again once it is back.`);
      peers = [peer];
    }
    const id = crypto.randomUUID();
    const ms = this.around.offerMs ?? OFFER_MS;
    const shown = printable(path, 200);
    const push: CoreMessage = {
      type: "file_request",
      transfer: id,
      from: here.name,
      path: shown,
      expiresAt: Date.now() + ms,
      ...(note ? { note } : {}),
    };
    return this.wait(id, holder, peers, push, `Nobody at ${holder.name} allowed ${shown}`, signal);
  }

  private async run(
    job: Job,
    call: CallId | undefined,
    signal?: AbortSignal,
    id: string = crypto.randomUUID(),
  ): Promise<{ ok: boolean; text: string }> {
    const { sender, target, listing } = job;
    const guest = [sender, target].find((c) => c.person !== "owner")?.device;
    const p: FileProgress = {
      transfer: id,
      from: sender.name,
      to: target.name,
      name: listing.name,
      bytes: listing.bytes,
      sent: 0,
      state: "waiting",
      ...(job.from.session ? { session: job.from.session } : {}),
      ...(call ? { call } : {}),
    };
    let shown = 0;
    const tell = (force = false) => {
      if (!force && Date.now() - shown < PROGRESS_MS) return;
      shown = Date.now();
      this.around.broadcast({ type: "file_progress", ...p }, guest);
    };
    tell(true);
    const key = `${sender.device ?? ""}>${target.device ?? ""}`;
    const before = this.queues.get(key) ?? Promise.resolve();
    const turn = Promise.withResolvers<void>();
    const chained = before.then(() => turn.promise);
    this.queues.set(key, chained);
    await before;
    let sink: Sink | undefined;
    try {
      if (signal?.aborted) throw new StepFailure("The send was cancelled.");
      const answer = await this.offer(id, job, signal);
      if (answer !== true) throw new StepFailure(answer === false ? `${target.name} refused ${listing.name}.` : answer);
      p.state = "sending";
      tell(true);
      sink = this.sinkOf(target, id);
      const source = this.sourceOf(sender, job.from.cwd, listing.base);
      const landed = await this.stream(
        id,
        job,
        source,
        sink,
        (sent) => {
          p.sent = sent;
          tell();
        },
        signal,
      );
      p.state = "done";
      p.sent = listing.bytes;
      p.text = landed;
      tell(true);
      this.arrived(target, sender.name, listing, landed);
      this.around.note(`file: ${printable(listing.name)} sent from ${sender.name} to ${target.name}`);
      const what =
        listing.kind === "folder"
          ? `the folder ${listing.name} (${listing.files.length} files, ${sizeText(listing.bytes)})`
          : `${listing.name} (${sizeText(listing.bytes)})`;
      const left = listing.skipped
        ? ` ${listing.skipped} links or other entries that are not plain files were left out.`
        : "";
      if (job.fetched) return { ok: true, text: `Fetched ${what} from ${sender.name}. It is at ${landed}.${left}` };
      return { ok: true, text: `Sent ${what} to ${target.name}. It is at ${landed} there.${left}` };
    } catch (error) {
      await sink?.abort().catch(() => {});
      p.state = "failed";
      const known = error instanceof StepFailure || error instanceof ReceiveFailure || error instanceof SendFailure;
      p.text = known ? (error as Error).message : `It failed: ${(error as Error).message}`;
      tell(true);
      return { ok: false, text: p.text };
    } finally {
      turn.resolve();
      if (this.queues.get(key) === chained) this.queues.delete(key);
    }
  }

  private async stream(
    id: string,
    job: { sender: Computer; listing: Listing },
    source: Source,
    sink: Sink,
    sent: (bytes: number) => void,
    signal?: AbortSignal,
  ): Promise<string> {
    const { listing } = job;
    const max = this.around.files().maxBytes ?? DEFAULT_MAX_BYTES;
    const files = listing.files.map(({ path, bytes }) => ({ path, bytes }));
    await sink.open({
      transfer: id,
      from: job.sender.name,
      name: listing.name,
      kind: listing.kind,
      files,
      maxBytes: max,
    });
    let total = 0;
    for (const [index, f] of listing.files.entries()) {
      // One part is read while the one before is written: at most two are held here.
      const read = (offset: number) => {
        const next = source.read(f.path, offset, Math.min(PART_MAX, f.bytes - offset));
        next.catch(() => {});
        return next;
      };
      let offset = 0;
      let next = f.bytes > 0 ? read(0) : undefined;
      while (next) {
        const part = await next;
        if (signal?.aborted) throw new StepFailure("The send was cancelled.");
        if (part.length === 0 || offset + part.length > f.bytes) {
          throw new StepFailure(`${f.path || listing.name} changed while it was sent.`);
        }
        const after = offset + part.length;
        next = after < f.bytes ? read(after) : undefined;
        await sink.write(index, offset, part);
        offset = after;
        total += part.length;
        sent(total);
      }
    }
    return sink.end(listing.files.map((f) => f.sha256));
  }

  private sourceOf(sender: Computer, cwd: string, base: string): Source {
    if (!sender.device) return localSource(base);
    return workerSource(this.callOf(sender.device, sender.root ?? cwd), base);
  }

  private sinkOf(target: Computer, id: string): Sink {
    if (!target.device) return localSink(this.around.files().inbox ?? join(homedir(), "wisp-inbox"));
    return workerSink(this.callOf(target.device, target.root!), id);
  }

  private callOf(device: string, cwd: string): Call {
    return (op, input) => this.around.workers.call(device, cwd, op, input);
  }

  /** Asks the receiving computer, or takes the file without asking where its owner allowed that. */
  private offer(id: string, job: Job, signal?: AbortSignal): Promise<boolean | string> {
    const { sender, target, listing } = job;
    const files = this.around.files();
    const auto = sender.person === "owner" && target.person === "owner" && files.ask !== true;
    // A fetch lands on the session's computer: its person asked for it when it is theirs.
    const mine = job.from.guest ? job.from.device : "owner";
    const fetched = job.fetched === true && target.person === mine;
    let peers: Peer[];
    if (!target.device) {
      if (fetched || auto || files.acceptFrom?.includes(sender.name)) return Promise.resolve(true);
      peers = [...this.watchers];
      if (!peers.length) {
        return Promise.resolve(
          `Nobody is at ${target.name} to accept files, and it takes none from ${sender.name} without asking.`,
        );
      }
    } else {
      const peer = this.around.workers.peerOf(target.device);
      if (!peer) return Promise.resolve(`${target.name} is away now. Try again once it is back.`);
      peers = [peer];
    }
    const ms = this.around.offerMs ?? OFFER_MS;
    const push: CoreMessage = {
      type: "file_offer",
      transfer: id,
      from: sender.name,
      name: listing.name,
      bytes: listing.bytes,
      files: listing.files.length,
      expiresAt: Date.now() + ms,
      ...(auto ? { auto: true } : {}),
      ...(fetched ? { fetched: true } : {}),
      ...(job.note ? { note: job.note } : {}),
    };
    return this.wait(id, target, peers, push, `Nobody accepted ${listing.name} at ${target.name}`, signal);
  }

  /** Sends `push` to `peers` and waits for `to`'s answer, or the time, or the cancel. */
  private wait(
    id: string,
    to: Computer,
    peers: Peer[],
    push: CoreMessage,
    late: string,
    signal?: AbortSignal,
  ): Promise<boolean | string> {
    const ms = this.around.offerMs ?? OFFER_MS;
    return new Promise((done) => {
      const timer = setTimeout(() => {
        const within =
          ms >= 60_000 ? `${Math.round(ms / 60_000)} minutes` : ms >= 1000 ? `${Math.round(ms / 1000)} s` : `${ms} ms`;
        w.settle(`${late} within ${within}.`);
      }, ms);
      const cancelled = () => w.settle("The send was cancelled.");
      const w: Waiting = {
        to,
        told: new Set(peers),
        settle: (answer) => {
          if (!this.waiting.has(id)) return;
          this.waiting.delete(id);
          clearTimeout(timer);
          signal?.removeEventListener("abort", cancelled);
          for (const peer of w.told) peer.send({ type: "file_offer_ended", transfer: id });
          done(answer);
        },
      };
      this.waiting.set(id, w);
      signal?.addEventListener("abort", cancelled, { once: true });
      for (const peer of peers) peer.send(push);
    });
  }

  /** A line in each session open on the receiving computer. Its agent is not prompted. */
  private arrived(target: Computer, from: string, listing: Listing, path: string) {
    for (const s of this.around.sessions.values()) {
      const there = target.device ? s.workerDevice === target.device : s.workerDevice === undefined;
      if (there && s.watched) s.received(from, listing.name, path, listing.bytes);
    }
  }

  /** `file_answer`, `watch_files` and `send_file`. Undefined for any other request. */
  request(peer: Peer, r: Request): Result | Promise<Result> | undefined {
    if (r.type === "send_file") return this.typed(peer, r);
    if (r.type === "watch_files") {
      if (!peer.local) throw new WispError("local_only", "watch_files only from the core's own machine");
      this.watchers.add(peer);
      return { type: "done" };
    }
    if (r.type !== "file_answer") return undefined;
    const w = typeof r.transfer === "string" ? this.waiting.get(r.transfer) : undefined;
    if (!w) throw new WispError("bad_request", "no file waits for that answer: it may have run out of time");
    const mine = w.to.device ? peer.device?.id === w.to.device : peer.local;
    if (!mine) throw new WispError("forbidden", "that file was not offered to this computer");
    w.settle(r.accept === true);
    return { type: "done" };
  }

  /** `send_file`: from where the person types, the core's machine or the folders their device lends. */
  private async typed(peer: Peer, r: Extract<Request, { type: "send_file" }>): Promise<Result> {
    if (typeof r.path !== "string" || r.path === "" || (r.to !== undefined && typeof r.to !== "string")) {
      throw new WispError("bad_request", "send_file needs a path");
    }
    let from: SendFrom;
    if (peer.local) {
      if (!isAbsolute(r.path)) throw new WispError("bad_request", "a path from / on this computer");
      from = { cwd: homedir(), guest: false };
    } else {
      const device = peer.device?.id;
      const w = device ? this.around.workers.list().find((x) => x.device === device) : undefined;
      if (!device || !w)
        throw new WispError("bad_request", "this computer lends no folder now, so nothing here can be sent");
      from = { cwd: w.root, device, guest: this.around.reachOf(device) === "own" };
    }
    const names = this.computers(from)
      .filter((c) => !c.here)
      .map((c) => c.name);
    const to = r.to ?? (names.length === 1 ? names[0] : undefined);
    if (to === undefined)
      throw new WispError("bad_request", `name a computer: ${names.join(", ") || "none can take it"}`);
    if (!names.includes(to)) {
      throw new WispError("bad_request", `no computer ${printable(to, 80)}: ${names.join(", ") || "none"} can take it`);
    }
    return { type: "sending", ...(await this.sendNow(from, { path: r.path, to })) };
  }

  /** A connection closed: an offer it alone could answer ends now. */
  gone(peer: Peer): void {
    this.watchers.delete(peer);
    for (const w of [...this.waiting.values()]) {
      if (!w.told.has(peer)) continue;
      w.told.delete(peer);
      if (w.to.device) w.settle(`${w.to.name}'s link dropped before it answered.`);
      else if (![...w.told].some((p) => this.watchers.has(p)))
        w.settle(`Nobody is at ${w.to.name} to accept it any more.`);
    }
  }
}

const OS_NAMES: Record<string, string> = { win32: "Windows", darwin: "macOS", linux: "Linux" };
