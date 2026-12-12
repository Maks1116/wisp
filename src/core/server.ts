import type { UnixSocketListener } from "bun";
import { chmodSync, existsSync, readdirSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { answers, claimSocket } from "./socket.ts";
import { buildId } from "../build.ts";
import { PROTOCOL, type Account, type CoreMessage, type Hello, type LimitWindow, type Option, type Request, type SessionId } from "../protocol.ts";
import type { CoreConfig } from "./config.ts";
import type { AgentChoice, Baseline, DriverFactory } from "./driver.ts";
import { coreInfoFor, handle, profilesFor, type HandlerContext } from "./handler.ts";
import { lockFile } from "./lock.ts";
import { printable } from "../wire/text.ts";
import { ensureDir } from "./log.ts";
import { stopFeeds, streamPeer, type Peer, type StreamPeer } from "./peer.ts";
import type { RemoteLayer } from "./remote-layer.ts";
import type { ProfileSpec } from "./profiles.ts";
import { Session, WispError, type SessionHooks } from "./session.ts";
import { coreSettings } from "./settings.ts";

export type { Baseline };
export { MAX_BUFFERED } from "./peer.ts";

export type CoreOptions = {
  data: string;
  socket: string;
  makeDriver: DriverFactory;
  note(line: string): void;
  /** Model, effort and mode for the agent of every new session. */
  defaults?: AgentChoice;
  /** Each backend's permission modes, for the welcome. */
  modes?: Record<string, Option[]>;
  /** Account profiles. `default` is added first when missing. */
  profiles?: ProfileSpec[];
  /** Move an agent to the next profile when its own reaches its limit, in `switchOrder` (else listing) order. */
  switchOnLimit?: boolean;
  switchOrder?: string[];
  /** `[remote]`: the encrypted listener for devices elsewhere. Off without `listen`. */
  remote?: CoreConfig["remote"];
  /**
   * The account a profile is signed into, as the backend reports it, or undefined when it is not
   * signed in. Asked only for profiles whose folder exists.
   */
  account?(profile: ProfileSpec): Promise<Account | undefined>;
  /** What the backend runs with under a profile when nothing is chosen. Asked at start, never awaited by `welcome`. */
  baseline?(profile: ProfileSpec): Promise<Baseline | undefined>;
  /** Drops what the backend keeps for a profile, so the next ask probes it afresh. */
  forget?(profile: ProfileSpec): void;
  /** For `core_info` and `set_config`: the config file, and the flags the core was started with. */
  config?: string;
  flags?: { allowBypass: boolean; keepApiKey: boolean };
  /** Reads the config file again. The core watches `config` and calls it on each change. */
  reload?(): { ok: true; config: CoreConfig } | { ok: false; problem: string };
  /** How long a client may take none of what is queued for it before it is dropped. */
  stallMs?: number;
  /** How often the config file is looked at, in ms. */
  watchMs?: number;
  /** Starts the remote side once the core runs: pairing, devices and the encrypted listener. */
  remoteLayer?(core: CoreInside): RemoteLayer;
};

export type { CoreInside, RemoteLayer } from "./remote-layer.ts";
import type { CoreInside } from "./remote-layer.ts";

export type Core = { stop(): Promise<void>; stopped: Promise<void> };

export class AlreadyRunning extends Error {}

export async function startCore(options: CoreOptions): Promise<Core> {
  const { data, socket: path, note } = options;
  const user = process.env.USER ?? "unknown";
  const build = buildId();
  /** Welcomed peers: they get broadcasts. */
  const peers = new Set<Peer>();
  /** Every open Unix socket peer, welcomed or not, to close on stop. */
  const opened = new Set<StreamPeer>();
  const sessions = new Map<SessionId, Session>();
  const limits = new Map<string, { backend: string; profile: string; windows: LimitWindow[] }>();
  let remote: RemoteLayer | undefined;
  const settings = coreSettings(options, {
    build,
    data,
    socket: path,
    note,
    broadcast,
    sessions: () => sessions.values(),
    remoteChanged: () => remote?.reconfigure(),
    remoteInfo: () => remote?.info(),
  });
  const hooks: SessionHooks = {
    data,
    makeDriver: options.makeDriver,
    note,
    get defaults() {
      return settings.hooks.defaults;
    },
    changed: (session) => broadcast({ type: "session", session: session.info() }),
    recorded(session, event) {
      // Only what may become a push: the rest costs one comparison.
      if (remote && (event.type === "asked" || event.type === "answered" || event.type === "turn_ended" || event.type === "agent_profile"))
        remote.sessionEvent({ id: session.id, describe: () => session.pushable }, event);
    },
    limited: (session) => remote?.limit({ id: session.id, describe: () => session.pushable }),
    limits(backend, profile, windows) {
      const key = JSON.stringify([backend, profile]);
      if (JSON.stringify(limits.get(key)?.windows) === JSON.stringify(windows)) return;
      limits.set(key, { backend, profile, windows });
      broadcast({ type: "limits", backend, profile, windows });
    },
    profiles: settings.hooks.profiles,
  };
  const context: HandlerContext = {
    data,
    note,
    sessions,
    peers: () => peers,
    settings,
    hooks,
    broadcast,
    config: options.config,
    allowBypass: options.flags?.allowBypass ?? false,
    devices: (peer, r) => remote?.devices(peer, r),
    manages,
  };

  claimSocket(path);
  if (await answers(path)) throw new AlreadyRunning(`a wisp core is already running on ${path}`);
  ensureDir(join(data, "sessions"));
  const lock = lockFile(join(data, "core.lock"));
  if ("heldBy" in lock) throw new AlreadyRunning(`a wisp core (${lock.heldBy}) is already using ${data}`);
  const unlock = lock.release;
  if (existsSync(path)) unlinkSync(path);
  for (const file of readdirSync(join(data, "sessions"))) {
    if (!file.endsWith(".jsonl")) continue;
    const id = file.slice(0, -".jsonl".length);
    sessions.set(id, Session.open(id, hooks));
  }
  settings.baselineOf(settings.defaultProfile()); // warmed now, so a first frame need not wait for it
  const stopWatching = settings.watch();

  let stopping: Promise<void> | undefined;
  let finished!: () => void;
  const stopped = new Promise<void>((resolve) => (finished = resolve));

  const events = { line: onLine, gone };
  const umask = process.umask(0o077);
  let listener: UnixSocketListener<StreamPeer>;
  try {
    listener = Bun.listen<StreamPeer>({
      unix: path,
      socket: {
        open(socket) {
          socket.data = streamPeer(
            { write: (b) => socket.write(b), end: () => socket.end(), terminate: () => socket.terminate() },
            { local: true, by: { kind: "user", name: user } },
            events,
            options.stallMs,
          );
          opened.add(socket.data);
        },
        data: (socket, chunk) => socket.data.receive(chunk),
        drain: (socket) => socket.data.drain(),
        close: (socket) => gone(socket.data),
        error: (socket) => gone(socket.data),
      },
    });
  } finally {
    process.umask(umask);
  }
  chmodSync(path, 0o600);
  remote = options.remoteLayer?.({
    data,
    note,
    user,
    line: onLine,
    gone,
    welcome,
    local: (message) => {
      for (const peer of peers) if (peer.local && peer.greeted) peer.send(message);
    },
    remote: () => settings.remote,
    changed: () => settings.pushInfo(),
  });
  note(`core ${build} listening on ${path}, data in ${data}, ${sessions.size} sessions`);

  /** One line from any peer: the greeting first, then requests. */
  function onLine(peer: StreamPeer, line: string) {
    let message: any;
    try {
      message = JSON.parse(line);
    } catch {
      if (!peer.greeted) return refuse(peer, "bad_request", "say hello first");
      return peer.send({ type: "error", code: "bad_request", message: "not JSON" });
    }
    if (!peer.greeted) return greet(peer, message);
    if (message?.type === "ping") return peer.send({ type: "pong" });
    if (!peer.local && remote?.early(peer, message)) return;
    const id = typeof message?.id === "number" ? message.id : undefined;
    if (id === undefined) return peer.send({ type: "error", code: "bad_request", message: "a request needs a numeric id" });
    if (!peers.has(peer)) return peer.send({ type: "error", id, code: "forbidden", message: "this device waits for the owner's approval" });
    Promise.resolve()
      .then(() => {
        if (stopping) throw new WispError("shutting_down", "the core is shutting down");
        return handle(context, peer, message as Request);
      })
      .then(
        (result) => peer.send({ type: "reply", id, result }),
        (error) => {
          if (error instanceof WispError) return peer.send({ type: "error", id, code: error.code, message: error.message });
          note(`internal error: ${error?.stack ?? error}`);
          peer.send({ type: "error", id, code: "internal", message: String(error?.message ?? error) });
        },
      )
      .then(() => {
        if (message.type === "shutdown" && peer.local) stop();
      });
  }

  /** The first line: a hello, or the connection is closed. A device elsewhere is the remote layer's to admit. */
  function greet(peer: StreamPeer, message: any) {
    if (message?.type !== "hello" || typeof message.client !== "string") return refuse(peer, "bad_request", "say hello first");
    if (message.protocol !== PROTOCOL) return refuse(peer, "unsupported", `this core speaks protocol ${PROTOCOL}, not ${printable(message.protocol, 16)}`);
    peer.greeted = true;
    if (peer.local) note(`client ${printable(message.client)} connected`);
    if (remote?.holds(peer, message as Hello)) return;
    welcome(peer);
  }

  /** The welcome and what a new client needs at once. The remote layer calls it once a device is approved. */
  function welcome(peer: Peer) {
    peers.add(peer);
    if (peer.device) note(`device ${printable(peer.device.name)} connected`);
    const profiles = profilesFor(peer, settings.withKnown(settings.hooks.profiles.list()), settings.remote.showEmail === true);
    peer.send({
      type: "welcome",
      protocol: PROTOCOL,
      core: build,
      user,
      modes: options.modes ?? {},
      profiles,
      local: peer.local,
      ...(peer.device ? { device: peer.device } : {}),
      home: homedir(), cwd: process.cwd(),
    });
    for (const { backend, profile, windows } of limits.values()) peer.send({ type: "limits", backend, profile, windows });
    const known = settings.agentDefaults();
    if (known) peer.send(known);
    else settings.baselineOf(settings.defaultProfile()); // asked again if the warm-up failed: pushed when it answers
  }

  function manages(peer: Peer): boolean {
    return peer.local || (remote?.manages(peer) ?? false);
  }

  function broadcast(message: CoreMessage) {
    const showEmail = settings.remote.showEmail === true;
    for (const peer of peers) {
      if (!peer.local && message.type === "core_info") peer.send(coreInfoFor(peer, message, showEmail, manages(peer)));
      else if (!peer.local && message.type === "profiles") peer.send({ ...message, profiles: profilesFor(peer, message.profiles, showEmail) });
      else peer.send(message);
    }
  }

  function refuse(peer: StreamPeer, code: "bad_request" | "unsupported", message: string) {
    if (peer.local || !remote) note(`client refused: ${message}`);
    else remote.refused(peer, `remote: refused a channel: ${message}`);
    peer.send({ type: "error", code, message });
    peer.close();
  }

  function gone(peer: StreamPeer, why?: string) {
    // A stranger's drop goes through the remote layer's per-address log limit.
    if (why && (peer.local || peer.device || !remote)) note(`client dropped: it ${why}`);
    else if (why) remote!.refused(peer, `client dropped: it ${why}`);
    peer.dead = true;
    peers.delete(peer);
    opened.delete(peer);
    for (const [id, subscriber] of peer.attached) sessions.get(id)?.detach(subscriber);
    peer.attached.clear();
    stopFeeds(peer);
  }

  function stop(): Promise<void> {
    stopping ??= (async () => {
      note("core shutting down");
      await remote?.stop();
      await Promise.all([...sessions.values()].map((s) => s.close()));
      for (const peer of new Set<Peer>([...peers, ...opened])) peer.close();
      listener.stop();
      if (existsSync(path)) unlinkSync(path);
      stopWatching();
      unlock();
      note("core stopped");
      finished();
    })();
    return stopping;
  }

  return { stop, stopped };
}
