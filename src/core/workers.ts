import type { CoreMessage, Request, Result, WorkChange, WorkerInfo, WorkTool } from "../protocol.ts";
import { cleanName, printable } from "../wire/text.ts";
import type { Peer } from "./peer.ts";
import { WispError } from "./session.ts";

/** What a worker's tool call gives the agent: text, and whether it worked. Nothing else of it is used. */
export type WorkResult = { ok: boolean; text: string; change?: WorkChange };

/** The most diff lines a change may carry: a larger one is dropped, its call still answered. */
export const CHANGE_LINES_MAX = 4000;

/** `change` when it has the shape of one and fits, else undefined. Only ever drawn, never acted on. */
export function workChange(change: unknown): WorkChange | undefined {
  const c = change as Partial<WorkChange> | undefined;
  if (typeof c !== "object" || c === null || typeof c.file !== "string" || c.file.length > 4096 || typeof c.created !== "boolean" || !Array.isArray(c.hunks)) return undefined;
  const num = (n: unknown) => Number.isInteger(n) && (n as number) >= 0;
  let lines = 0;
  for (const h of c.hunks) {
    if (typeof h !== "object" || h === null || !num(h.oldStart) || !num(h.oldLines) || !num(h.newStart) || !num(h.newLines)) return undefined;
    if (!Array.isArray(h.lines) || !h.lines.every((l) => typeof l === "string" && l.length <= 10_000)) return undefined;
    lines += h.lines.length;
  }
  if (lines > CHANGE_LINES_MAX) return undefined;
  return { file: c.file, created: c.created, hunks: c.hunks.map((h) => ({ oldStart: h.oldStart, oldLines: h.oldLines, newStart: h.newStart, newLines: h.newLines, lines: [...h.lines] })) };
}

/** The tools a worker runs. */
export const WORK_TOOLS: readonly WorkTool[] = ["read", "write", "edit", "glob", "grep", "run"];

/** How long a call may take before it fails, and the extra a `run` gets over its own timeout. */
export const WORK_MS = 120_000;
export const RUN_SLACK_MS = 15_000;
/** The most text a worker's answer carries to the agent. */
export const WORK_TEXT_MAX = 100_000;

type Live = { peer: Peer; info: WorkerInfo; calls: Map<string, (result: WorkResult) => void> };

export type WorkersAround = {
  /** Whether the core's machine let this device take work. Asked at the offer and at each call. */
  mayWork(peer: Peer): boolean;
  /** The list of workers changed. */
  changed(): void;
  note(line: string): void;
  /** Sends a worker notice to local connections, approver devices and the worker's own device. */
  tell?(message: Extract<CoreMessage, { type: "worker_joined" | "worker_left" }>, device: string): void;
  /** True the first time this device offers since it was paired. */
  firstOffer?(peer: Peer): boolean;
  /** The deadline of a call with no timeout of its own, in ms. Tests shorten it. */
  workMs?: number;
  /** How long a worker's link may be gone before `worker_left`, in ms. */
  graceMs?: number;
};

/** How long a worker may be away before it is said to have left: a reconnect blip says nothing. */
export const LEFT_GRACE_MS = 10_000;

/** What the older worker of a device is told when the same device offers from another connection. */
export const REPLACED = "this device offered a worker again from another place, which takes over: this one stops";

/**
 * The workers connected now, one per device, by device id. A worker lasts as long as the
 * connection that offered it: its calls in flight fail when that connection drops.
 */
export class Workers {
  private readonly live = new Map<string, Live>();
  /** Workers whose link went, by device, until the grace runs out or they come back. */
  private readonly away = new Map<string, { info: WorkerInfo; timer: ReturnType<typeof setTimeout> }>();

  constructor(private readonly around: WorkersAround) {}

  list(): WorkerInfo[] {
    return [...this.live.values()].map((w) => ({ ...w.info }));
  }

  byName(name: string): WorkerInfo | undefined {
    const found = [...this.live.values()].find((w) => w.info.name === name);
    return found && { ...found.info };
  }

  /** `offer_worker` and `work_done`. Undefined for any other request. */
  request(peer: Peer, r: Request): Result | undefined {
    if (r.type === "offer_worker") return this.offer(peer, r);
    if (r.type === "work_done") return this.done(peer, r);
    return undefined;
  }

  private offer(peer: Peer, r: Extract<Request, { type: "offer_worker" }>): Result {
    const device = peer.device;
    if (!device || !this.around.mayWork(peer)) throw new WispError("forbidden", "this device may not take work: the core's machine can allow it with set_device worker");
    const name = cleanName(r.name);
    if (!name) throw new WispError("bad_request", "a worker needs a name");
    if (typeof r.os !== "string" || !/^[a-z0-9_-]{1,32}$/.test(r.os)) throw new WispError("bad_request", "os is a platform name such as linux");
    if (r.shell !== undefined && (typeof r.shell !== "string" || r.shell.length > 40 || printable(r.shell, 40) !== r.shell)) throw new WispError("bad_request", "shell is a short name");
    if (typeof r.root !== "string" || r.root === "" || r.root.length > 4096 || printable(r.root, 4096) !== r.root) throw new WispError("bad_request", "root must be a path");
    // The same device again: a worker that redialled before its old link was seen to drop. The new link wins.
    // A second process of the same device is told and stops: one worker per device, the newest.
    const before = this.live.get(device.id);
    if (before?.peer === peer) throw new WispError("bad_request", "this connection already offers a worker");
    const taken = this.byName(name);
    if (taken && taken.device !== device.id) throw new WispError("bad_request", `a worker named ${name} is already connected`);
    if (before) {
      before.peer.send({ type: "worker_replaced", message: REPLACED });
      this.gone(before.peer, true);
    }
    const info: WorkerInfo = { name, os: r.os, root: r.root, device: device.id, ...(r.shell ? { shell: r.shell } : {}) };
    const back = this.away.get(device.id);
    if (back) clearTimeout(back.timer);
    this.away.delete(device.id);
    this.live.set(device.id, { peer, info, calls: new Map() });
    this.around.note(`worker ${name} offered by device ${printable(device.name)}`);
    const first = this.around.firstOffer?.(peer) ?? false;
    // The same worker again after a blip, or a link it replaced, is no news.
    const same = (b?: WorkerInfo) => b !== undefined && b.name === name && b.root === r.root;
    if (first || !(same(back?.info) || same(before?.info))) this.around.tell?.({ type: "worker_joined", name, os: r.os, root: r.root, device: device.id, first }, device.id);
    this.around.changed();
    return { type: "done" };
  }

  private done(peer: Peer, r: Extract<Request, { type: "work_done" }>): Result {
    const w = peer.device && this.live.get(peer.device.id);
    const settle = w && w.peer === peer && typeof r.call === "string" ? w.calls.get(r.call) : undefined;
    if (!settle) throw new WispError("bad_request", "no call waits under that id: it may have run out of time");
    if (typeof r.ok !== "boolean" || typeof r.text !== "string") throw new WispError("bad_request", "work_done needs ok and text");
    const change = r.ok ? workChange(r.change) : undefined;
    settle({ ok: r.ok, text: r.text.length > WORK_TEXT_MAX ? `${r.text.slice(0, WORK_TEXT_MAX)}\n[cut: the answer was longer]` : r.text, ...(change ? { change } : {}) });
    return { type: "done" };
  }

  /**
   * A connection closed: the worker it offered goes, and its calls fail. It is said to have left
   * once the grace runs out without it back, unless a newer offer took its place (`replaced`).
   */
  gone(peer: Peer, replaced = false): void {
    for (const [id, w] of this.live) {
      if (w.peer !== peer) continue;
      this.live.delete(id);
      for (const settle of w.calls.values()) settle({ ok: false, text: `The worker ${w.info.name} disconnected before it answered. Whether the call ran there is unknown.` });
      this.around.note(`worker ${w.info.name} gone`);
      if (!replaced) {
        const timer = setTimeout(() => {
          this.away.delete(id);
          this.around.tell?.({ type: "worker_left", name: w.info.name, device: id }, id);
        }, this.around.graceMs ?? LEFT_GRACE_MS);
        this.away.set(id, { info: w.info, timer });
      }
      this.around.changed();
    }
  }

  /** The core stops: no notice is said after. */
  stop(): void {
    for (const a of this.away.values()) clearTimeout(a.timer);
    this.away.clear();
  }

  /**
   * Runs `tool` on the worker of `device` in `cwd`. Always resolves: a worker that is gone, drops
   * mid-call or misses the deadline gives a failure the agent reads, and the turn goes on.
   */
  call(device: string, cwd: string, tool: WorkTool, input: Record<string, unknown>): Promise<WorkResult> {
    const w = this.live.get(device);
    if (!w) return Promise.resolve({ ok: false, text: "The worker for this session is not connected now. Its link may have dropped: it takes calls again as soon as it is back, so try again in a while or ask the person to check it." });
    if (!this.around.mayWork(w.peer)) {
      this.gone(w.peer);
      return Promise.resolve({ ok: false, text: "The worker for this session may no longer take work." });
    }
    const asked = tool === "run" && typeof input.timeout === "number" ? Math.min(Math.max(input.timeout, 1000), 600_000) + RUN_SLACK_MS : 0;
    const ms = Math.max(asked, this.around.workMs ?? WORK_MS);
    const call = crypto.randomUUID();
    return new Promise<WorkResult>((resolve) => {
      const timer = setTimeout(() => settle({ ok: false, text: `The worker ${w.info.name} did not answer within ${ms >= 1000 ? `${Math.round(ms / 1000)} s` : `${ms} ms`}. Whether the call ran there is unknown.` }), ms);
      const settle = (result: WorkResult) => {
        clearTimeout(timer);
        w.calls.delete(call);
        resolve(result);
      };
      w.calls.set(call, settle);
      w.peer.send({ type: "work", call, cwd, tool, input });
    });
  }
}
