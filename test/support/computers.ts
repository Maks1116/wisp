// Computers around a fake core for the file tests: real workers on real encrypted links.
import { expect } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { channel } from "../../src/client/channel.ts";
import { connectOver } from "../../src/client/connection.ts";
import type { CoreOptions } from "../../src/core/core-options.ts";
import type { SessionFiles } from "../../src/core/driver.ts";
import { remoteLayer } from "../../src/core/remote.ts";
import type { CoreMessage, RequestBody } from "../../src/protocol.ts";
import { toHex } from "../../src/wire/bytes.ts";
import { generateKeyPair } from "../../src/wire/noise.ts";
import { Lent } from "../../src/worker/lent.ts";
import type { McpHub } from "../../src/worker/mcp.ts";
import { realRoot } from "../../src/worker/paths.ts";
import { keepServing } from "../../src/worker/serve.ts";
import type { FileHandlers } from "../../src/worker/transfer.ts";
import { type FakeCore, startFake, tempDir, type Watched } from "./harness.ts";

/** Replies are read by the field each test needs. */
export const ask = (c: { request(body: RequestBody): Promise<unknown> }, body: RequestBody) =>
  c.request(body) as Promise<any>;

export async function until(check: () => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await Bun.sleep(5);
  expect(check()).toBe(true);
}

export const bytes = (n: number) => {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = (i * 7 + (i >> 11)) & 255;
  return b;
};

/** One test's core, its computers and what to stop after. */
export class Rig {
  readonly dir = tempDir();
  fake!: FakeCore;
  readonly ends: (() => void)[] = [];

  async start(extra: Partial<CoreOptions> = {}): Promise<Watched> {
    this.fake = await startFake(join(this.dir.path, "core"), {
      remote: { listen: "127.0.0.1:0" },
      remoteLayer: remoteLayer({ handshakeMs: 300 }),
      fileOfferMs: 2000,
      ...extra,
      files: { inbox: join(this.dir.path, "inbox"), ...extra.files },
    });
    return this.fake.client();
  }

  async stop() {
    for (const end of this.ends.splice(0)) end();
    await this.fake?.core.stop();
    this.dir[Symbol.dispose]();
  }

  /** A computer sharing a folder. `lent`: its folders, when the test adds some. */
  async computer(
    owner: Watched,
    name: string,
    reach: "all" | "own",
    files: FileHandlers = {},
    lent?: (root: string) => Lent,
    mcp?: (lent: Lent) => McpHub,
  ) {
    const info = await ask(owner, { type: "core_info" });
    const keys = generateKeyPair();
    await ask(owner, { type: "approve_device", key: toHex(keys.publicKey), name, approver: false });
    const id = (await ask(owner, { type: "list_devices" })).devices.find((d: { name: string }) => d.name === name).id;
    await ask(owner, { type: "set_device", device: id, worker: true, ...(reach === "own" ? { reach } : {}) });
    mkdirSync(join(this.dir.path, name));
    const root = realRoot(join(this.dir.path, name));
    const core = { name: "main", key: info.remote.key, addresses: [`ws://${info.remote.address}/`], added: 0 };
    const stop = new AbortController();
    this.ends.push(() => stop.abort());
    const notes: string[] = [];
    const progress: CoreMessage[] = [];
    const folders = lent?.(root) ?? (mcp ? new Lent(root) : undefined);
    const hub = folders && mcp?.(folders);
    await hub?.refresh();
    if (hub) this.ends.push(() => void hub.stop());
    void keepServing(() => connectOver(channel(core, keys, "test worker"), "test worker"), {
      core: "main",
      name,
      root,
      ...(folders ? { lent: folders } : {}),
      ...(hub ? { mcp: hub } : {}),
      note: (l) => notes.push(l),
      stop: stop.signal,
      sleep: () => Bun.sleep(20),
      files: { ...files, progress: (p) => progress.push({ type: "file_progress", ...p }) },
    });
    await until(() => notes.some((l) => l.startsWith("connected to main")));
    return { root, id, keys, stop, progress, url: core.addresses[0]! };
  }

  /** The file tools of a new session's agent. */
  async filesOf(owner: Watched, cwd: string, worker?: string): Promise<SessionFiles> {
    const { session } = await ask(owner, { type: "create_session", cwd, ...(worker ? { worker } : {}) });
    await ask(owner, { type: "agent_options", session: session.id });
    return this.fake.factory.drivers.at(-1)!.ctx.files!;
  }

  /** The owner at the core's machine, answering each file offered or asked for there. */
  async watching(owner: Watched, accept: boolean, seen: CoreMessage[] = []) {
    await ask(owner, { type: "watch_files" });
    let i = 0;
    let live = true;
    this.ends.push(() => {
      live = false;
    });
    void (async () => {
      while (live) {
        for (; i < owner.statuses.length; i++) {
          const m = owner.statuses[i] as unknown as CoreMessage;
          if (m.type !== "file_offer" && m.type !== "file_request") continue;
          seen.push(m);
          void ask(owner, { type: "file_answer", transfer: m.transfer, accept });
        }
        await Bun.sleep(5);
      }
    })();
  }
}
