import type { Request, Result, WorkerInfo, WorkTool } from "../protocol.ts";
import { cleanName, printable } from "../wire/text.ts";
import type { Peer } from "./peer.ts";
import { WispError } from "./session.ts";

/** What a worker's tool call gives the agent: text, and whether it worked. Nothing else of it is used. */
export type WorkResult = { ok: boolean; text: string };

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
  /** The deadline of a call with no timeout of its own, in ms. Tests shorten it. */
  workMs?: number;
};

/**
 * The workers connected now, one per device, by device id. A worker lasts as long as the
 * connection that offered it: its calls in flight fail when that connection drops.
 */
export class Workers {
  private readonly live = new Map<string, Live>();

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
    if (typeof r.root !== "string" || r.root === "" || r.root.length > 4096 || printable(r.root, 4096) !== r.root) throw new WispError("bad_request", "root must be a path");
    if (this.live.has(device.id)) throw new WispError("bad_request", "this device already offers a worker");
    if (this.byName(name)) throw new WispError("bad_request", `a worker named ${name} is already connected`);
    this.live.set(device.id, { peer, info: { name, os: r.os, root: r.root, device: device.id }, calls: new Map() });
    this.around.note(`worker ${name} offered by device ${printable(device.name)}`);
    this.around.changed();
    return { type: "done" };
  }

  private done(peer: Peer, r: Extract<Request, { type: "work_done" }>): Result {
    const w = peer.device && this.live.get(peer.device.id);
    const settle = w && w.peer === peer && typeof r.call === "string" ? w.calls.get(r.call) : undefined;
    if (!settle) throw new WispError("bad_request", "no call waits under that id: it may have run out of time");
    if (typeof r.ok !== "boolean" || typeof r.text !== "string") throw new WispError("bad_request", "work_done needs ok and text");
    settle({ ok: r.ok, text: r.text.length > WORK_TEXT_MAX ? `${r.text.slice(0, WORK_TEXT_MAX)}\n[cut: the answer was longer]` : r.text });
    return { type: "done" };
  }

  /** A connection closed: the worker it offered goes, and its calls fail. */
  gone(peer: Peer): void {
    for (const [id, w] of this.live) {
      if (w.peer !== peer) continue;
      this.live.delete(id);
      for (const settle of w.calls.values()) settle({ ok: false, text: `The worker ${w.info.name} disconnected before it answered. Whether the call ran there is unknown.` });
      this.around.note(`worker ${w.info.name} gone`);
      this.around.changed();
    }
  }

  /**
   * Runs `tool` on the worker of `device` in `cwd`. Always resolves: a worker that is gone, drops
   * mid-call or misses the deadline gives a failure the agent reads, and the turn goes on.
   */
  call(device: string, cwd: string, tool: WorkTool, input: Record<string, unknown>): Promise<WorkResult> {
    const w = this.live.get(device);
    if (!w) return Promise.resolve({ ok: false, text: "The worker for this session is not connected. Ask the person to start it again: wisp worker." });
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
