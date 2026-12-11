import type { Socket, UnixSocketListener } from "bun";
import { chmodSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import {
  MAX_LINE,
  PROTOCOL,
  type Account,
  type Actor,
  type CoreInfo,
  type CoreMessage,
  type LimitWindow,
  type Option,
  type Profile,
  type Request,
  type Result,
  type SessionId,
} from "../protocol.ts";
import type { AgentChoice, Baseline, DriverFactory } from "./driver.ts";

export type { Baseline };
import { buildId } from "../build.ts";
import { lockFile } from "./lock.ts";
import { ensureDir } from "./log.ts";
import { listFiles } from "./files.ts";
import { DEFAULT_PROFILE, profileList, type ProfileSpec } from "./profiles.ts";
import { Session, WispError, logPath, removeSessionFiles, titleFrom, type SessionHooks, type Subscriber } from "./session.ts";

/** Bytes queued for one client past which it is dropped rather than buffered further. */
export const MAX_BUFFERED = 4 * MAX_LINE;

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
  /**
   * The account a profile is signed into, as the backend reports it, or undefined when it is not
   * signed in. Asked only for profiles whose folder exists.
   */
  account?(profile: ProfileSpec): Promise<Account | undefined>;
  /** What the backend runs with under a profile when nothing is chosen. Asked at start, never awaited by `welcome`. */
  baseline?(profile: ProfileSpec): Promise<Baseline | undefined>;
  /** For `core_info`: the config file read at start and the flags the core was started with. */
  config?: string;
  flags?: { allowBypass: boolean; keepApiKey: boolean };
};

/** How long one profile's account may take to answer before it is shown without one. */
const ACCOUNT_WAIT_MS = 10_000;

export type Core = { stop(): Promise<void>; stopped: Promise<void> };

export class AlreadyRunning extends Error {}

type Conn = {
  socket: Socket<Conn>;
  input: Buffer;
  output: Buffer[];
  queued: number;
  greeted: boolean;
  closing: boolean;
  dead: boolean;
  attached: Map<SessionId, Subscriber>;
};

export async function startCore(options: CoreOptions): Promise<Core> {
  const { data, socket: path, note } = options;
  const user = process.env.USER ?? "unknown";
  const build = buildId();
  const conns = new Set<Conn>();
  const limits = new Map<string, { backend: string; profile: string; windows: LimitWindow[] }>();
  const given = options.profiles ?? [];
  const specs: ProfileSpec[] = given.some((p) => p.id === DEFAULT_PROFILE) ? given : [{ id: DEFAULT_PROFILE }, ...given];
  /** Each profile's baseline once the backend answered. A failed ask is tried again on next use. */
  const baselines = new Map<string, Baseline>();
  const asking = new Map<string, Promise<Baseline | undefined>>();
  const defaultProfile = options.defaults?.profile ?? DEFAULT_PROFILE;
  function baselineOf(profile: string): Baseline | undefined {
    const known = baselines.get(profile);
    if (known) return known;
    const spec = specs.find((s) => s.id === profile);
    if (!options.baseline || !spec || asking.has(profile)) return undefined;
    const asked = options
      .baseline(spec)
      .then((b) => {
        if (!b) return undefined;
        baselines.set(profile, b);
        for (const session of sessions.values()) if (session.profileOf() === profile) session.fill(b);
        if (profile === defaultProfile) broadcast(agentDefaults()!);
        return b;
      })
      .catch(() => {
        note(`the backend's models for ${profile} could not be read`);
        return undefined;
      })
      .finally(() => asking.delete(profile));
    asking.set(profile, asked);
    return undefined;
  }
  /** What a prompt in a new session would run with, once the backend answered for the default profile. */
  function agentDefaults(): CoreMessage | undefined {
    const b = baselines.get(defaultProfile);
    if (!b) return undefined;
    const d = options.defaults ?? {};
    const model = d.model ?? b.model;
    const entry = b.models.find((m) => m.id === model);
    const mode = d.mode ?? b.mode;
    return {
      type: "agent_defaults",
      backend: "claude",
      model,
      ...(entry?.resolved ? { resolved: entry.resolved } : {}),
      ...(entry?.name ? { modelName: entry.name } : {}),
      ...(d.effort ? { effort: d.effort } : {}),
      ...(mode ? { mode } : {}),
      profile: defaultProfile,
    };
  }
  /** The last account each profile reported, for the welcome. Kept in memory only. */
  const accounts = new Map<string, Account>();
  const withKnown = (list: Profile[]): Profile[] =>
    list.map((p) => (p.available && accounts.has(p.id) ? { ...p, account: accounts.get(p.id)! } : p));
  /** The profiles with each available one's account asked afresh. Errors are noted without their text, which may name the account. */
  async function profilesNow(): Promise<Profile[]> {
    const list = profileList(specs);
    const ask = options.account;
    if (!ask) return list;
    await Promise.all(
      list.map(async (p) => {
        if (!p.available) return accounts.delete(p.id);
        const spec = specs.find((s) => s.id === p.id)!;
        const timeout = new Promise<"late">((done) => setTimeout(() => done("late"), ACCOUNT_WAIT_MS).unref?.());
        try {
          const account = await Promise.race([ask(spec), timeout]);
          if (account === "late") return note(`account of ${p.id} did not answer in time`);
          if (account) accounts.set(p.id, account);
          else accounts.delete(p.id);
        } catch {
          note(`account of ${p.id} could not be read`);
        }
      }),
    );
    return withKnown(list);
  }
  const hooks: SessionHooks = {
    data,
    makeDriver: options.makeDriver,
    note,
    defaults: options.defaults,
    changed: (session) => broadcast({ type: "session", session: session.info() }),
    limits(backend, profile, windows) {
      const key = JSON.stringify([backend, profile]);
      if (JSON.stringify(limits.get(key)?.windows) === JSON.stringify(windows)) return;
      limits.set(key, { backend, profile, windows });
      broadcast({ type: "limits", backend, profile, windows });
    },
    profiles: {
      list: () => profileList(specs),
      order: options.switchOrder ?? specs.map((p) => p.id),
      switchOnLimit: options.switchOnLimit ?? false,
      limited: new Map(),
    },
  };
  claimSocket(path);
  if (await answers(path)) throw new AlreadyRunning(`a wisp core is already running on ${path}`);
  ensureDir(join(data, "sessions"));
  const lock = lockFile(join(data, "core.lock"));
  if ("heldBy" in lock) throw new AlreadyRunning(`a wisp core (${lock.heldBy}) is already using ${data}`);
  const unlock = lock.release;
  if (existsSync(path)) unlinkSync(path);
  const sessions = new Map<SessionId, Session>();
  for (const file of readdirSync(join(data, "sessions"))) {
    if (!file.endsWith(".jsonl")) continue;
    const id = file.slice(0, -".jsonl".length);
    sessions.set(id, Session.open(id, hooks));
  }
  baselineOf(defaultProfile); // warmed now, so a first frame need not wait for it

  let stopping: Promise<void> | undefined;
  let finished!: () => void;
  const stopped = new Promise<void>((resolve) => (finished = resolve));

  const umask = process.umask(0o077);
  let listener: UnixSocketListener<Conn>;
  try {
    listener = Bun.listen<Conn>({
      unix: path,
      socket: {
        open(socket) {
          const conn: Conn = { socket, input: Buffer.alloc(0), output: [], queued: 0, greeted: false, closing: false, dead: false, attached: new Map() };
          socket.data = conn;
          conns.add(conn);
        },
        data(socket, chunk) {
          const conn = socket.data;
          conn.input = conn.input.length ? Buffer.concat([conn.input, chunk]) : Buffer.from(chunk);
          let nl: number;
          while (!conn.dead && (nl = conn.input.indexOf(10)) !== -1) {
            if (nl > MAX_LINE) return drop(conn, "sent a line over MAX_LINE");
            const line = conn.input.subarray(0, nl).toString("utf8");
            conn.input = conn.input.subarray(nl + 1);
            onLine(conn, line);
          }
          if (conn.input.length > MAX_LINE) drop(conn, "sent a line over MAX_LINE");
        },
        drain(socket) {
          flush(socket.data);
        },
        close(socket) {
          forget(socket.data);
        },
        error(socket) {
          forget(socket.data);
        },
      },
    });
  } finally {
    process.umask(umask);
  }
  chmodSync(path, 0o600);
  note(`core ${build} listening on ${path}, data in ${data}, ${sessions.size} sessions`);

  function onLine(conn: Conn, line: string) {
    let message: any;
    try {
      message = JSON.parse(line);
    } catch {
      return send(conn, { type: "error", code: "bad_request", message: "not JSON" });
    }
    if (!conn.greeted) {
      if (message?.type !== "hello") return refuse(conn, "bad_request", "say hello first");
      if (message.protocol !== PROTOCOL)
        return refuse(conn, "unsupported", `this core speaks protocol ${PROTOCOL}, not ${message.protocol}`);
      conn.greeted = true;
      note(`client ${String(message.client)} connected`);
      send(conn, { type: "welcome", protocol: PROTOCOL, core: build, user, modes: options.modes ?? {}, profiles: withKnown(profileList(specs)) });
      for (const { backend, profile, windows } of limits.values()) send(conn, { type: "limits", backend, profile, windows });
      const known = agentDefaults();
      if (known) send(conn, known);
      else baselineOf(defaultProfile); // asked again if the warm-up failed: pushed when it answers
      return;
    }
    const id = typeof message?.id === "number" ? message.id : undefined;
    if (id === undefined) return send(conn, { type: "error", code: "bad_request", message: "a request needs a numeric id" });
    Promise.resolve()
      .then(() => {
        if (stopping) throw new WispError("shutting_down", "the core is shutting down");
        return handle(conn, message as Request);
      })
      .then(
        (result) => send(conn, { type: "reply", id, result }),
        (error) => {
          if (error instanceof WispError) return send(conn, { type: "error", id, code: error.code, message: error.message });
          note(`internal error: ${error?.stack ?? error}`);
          send(conn, { type: "error", id, code: "internal", message: String(error?.message ?? error) });
        },
      )
      .then(() => {
        if (message.type === "shutdown") stop();
      });
  }

  function handle(conn: Conn, r: Request): Result | Promise<Result> {
    const by: Actor = { kind: "user", name: user };
    const done: Result = { type: "done" };
    switch (r.type) {
      case "list_sessions": {
        const all = [...sessions.values()].map((s) => s.info()).filter((s) => r.archived === true || !s.archived);
        return { type: "sessions", sessions: all.sort((a, b) => b.updatedAt - a.updatedAt) };
      }
      case "create_session": {
        need(typeof r.cwd === "string" && isAbsolute(r.cwd) && isDir(r.cwd), "cwd must be an absolute path to a folder");
        need(r.title === undefined || typeof r.title === "string", "title must be a string");
        need(optionalString(r.like), "like must be a session id");
        const id = newId();
        const like = r.like === undefined ? undefined : sessions.get(r.like)?.choices();
        const session = Session.create(id, r.cwd, titleFrom(r.title ?? ""), by, hooks, like);
        sessions.set(id, session);
        const baseline = baselineOf(session.profileOf());
        if (baseline) session.fill(baseline);
        note(`session ${id} created in ${r.cwd}`);
        return { type: "session", session: session.info() };
      }
      case "attach": {
        const session = find(r.session);
        const previous = conn.attached.get(r.session);
        if (previous) session.detach(previous);
        const subscriber: Subscriber = (m) => send(conn, m);
        session.attach(subscriber, r.from);
        conn.attached.set(r.session, subscriber);
        return done;
      }
      case "detach": {
        const session = find(r.session);
        const subscriber = conn.attached.get(r.session);
        if (subscriber) session.detach(subscriber);
        conn.attached.delete(r.session);
        return done;
      }
      case "set_title":
        need(typeof r.title === "string", "set_title needs a title");
        find(r.session).setTitle(by, r.title);
        return done;
      case "prompt":
        need(typeof r.text === "string" && optionalString(r.agent), "prompt needs text");
        return find(r.session).send(by, r.agent, r.text);
      case "unqueue":
        need(typeof r.queued === "string", "unqueue needs queued");
        find(r.session).unqueue(by, r.queued);
        return done;
      case "run_queue":
        need(optionalString(r.agent), "agent must be a string");
        find(r.session).runQueue(r.agent);
        return done;
      case "list_files": {
        need(typeof r.query === "string", "list_files needs a query");
        need(r.limit === undefined || (Number.isInteger(r.limit) && r.limit > 0), "limit must be a positive whole number");
        const session = find(r.session);
        return listFiles(session.info().cwd, r.query, Math.min(r.limit ?? 50, 1000)).then((files) => ({ type: "files", files }));
      }
      case "archive_session":
        need(typeof r.archived === "boolean", "archive_session needs archived");
        find(r.session).archive(by, r.archived);
        return done;
      case "delete_session": {
        const session = find(r.session);
        if (session.busy) throw new WispError("turn_running", "a turn is running in this session");
        sessions.delete(r.session);
        for (const c of conns) c.attached.delete(r.session);
        return session.close().then(() => {
          removeSessionFiles(data, r.session);
          note(`session ${r.session} deleted`);
          broadcast({ type: "session_deleted", session: r.session });
          return done;
        });
      }
      case "answer":
        need(typeof r.ask === "string" && typeof r.choice === "string", "answer needs ask and choice");
        find(r.session).answer(by, r.ask, r.choice);
        return done;
      case "cancel":
        need(optionalString(r.agent), "agent must be a string");
        find(r.session).cancel(by, r.agent);
        return done;
      case "agent_options":
        need(optionalString(r.agent), "agent must be a string");
        return find(r.session)
          .options(r.agent)
          .then(async (o): Promise<Result> => ({ type: "agent_options", ...o, profiles: await profilesNow() }));
      case "configure_agent": {
        need(optionalString(r.agent), "agent must be a string");
        need(r.model === undefined || (typeof r.model === "string" && r.model !== ""), "model must be a name");
        need(r.effort === undefined || r.effort === null || (typeof r.effort === "string" && r.effort !== ""), "effort must be a level or null");
        need(r.mode === undefined || (typeof r.mode === "string" && r.mode !== ""), "mode must be a name");
        need(r.profile === undefined || (typeof r.profile === "string" && r.profile !== ""), "profile must be a name");
        need(
          r.model !== undefined || r.effort !== undefined || r.mode !== undefined || r.profile !== undefined,
          "configure_agent needs a model, an effort, a mode or a profile",
        );
        const change: AgentChoice = {};
        if (r.model !== undefined) change.model = r.model;
        if (r.effort !== undefined) change.effort = r.effort;
        if (r.mode !== undefined) change.mode = r.mode;
        if (r.profile !== undefined) change.profile = r.profile;
        return find(r.session)
          .configure(by, r.agent, change)
          .then(() => done);
      }
      case "core_info": {
        const { switchOnLimit, order } = hooks.profiles!;
        const defaults: CoreInfo["defaults"] = { ...(options.defaults ?? {}), switchOnLimit, switchOrder: order };
        return profilesNow().then(
          (profiles): Result => ({
            type: "core_info",
            core: build,
            data,
            socket: path,
            ...(options.config ? { config: options.config } : {}),
            allowBypass: options.flags?.allowBypass ?? false,
            keepApiKey: options.flags?.keepApiKey ?? false,
            defaults,
            profiles,
          }),
        );
      }
      case "shutdown":
        return done;
      default:
        throw new WispError("bad_request", `unknown request ${(r as { type?: unknown }).type}`);
    }
  }

  function find(id: unknown): Session {
    const session = typeof id === "string" ? sessions.get(id) : undefined;
    if (!session) throw new WispError("unknown_session", `no session ${String(id)}`);
    return session;
  }

  function newId(): SessionId {
    while (true) {
      const id = crypto.randomUUID().replaceAll("-", "").slice(0, 12);
      if (!sessions.has(id) && !existsSync(logPath(data, id))) return id;
    }
  }

  function broadcast(message: CoreMessage) {
    for (const conn of conns) if (conn.greeted) send(conn, message);
  }

  function send(conn: Conn, message: CoreMessage) {
    if (conn.dead) return;
    const bytes = Buffer.from(JSON.stringify(message) + "\n");
    conn.output.push(bytes);
    conn.queued += bytes.length;
    if (conn.queued > MAX_BUFFERED) return drop(conn, `fell ${conn.queued} bytes behind`);
    if (conn.output.length === 1) flush(conn);
  }

  function flush(conn: Conn) {
    while (conn.output.length && !conn.dead) {
      const head = conn.output[0]!;
      const written = Math.max(conn.socket.write(head), 0);
      conn.queued -= written;
      if (written < head.length) {
        conn.output[0] = head.subarray(written);
        return;
      }
      conn.output.shift();
    }
    if (conn.closing && !conn.dead) conn.socket.end();
  }

  function refuse(conn: Conn, code: "bad_request" | "unsupported", message: string) {
    note(`client refused: ${message}`);
    send(conn, { type: "error", code, message });
    conn.closing = true;
    flush(conn);
  }

  function drop(conn: Conn, why: string) {
    note(`client dropped: it ${why}`);
    conn.socket.terminate();
    forget(conn);
  }

  function forget(conn: Conn) {
    if (conn.dead) return;
    conn.dead = true;
    conns.delete(conn);
    for (const [id, subscriber] of conn.attached) sessions.get(id)?.detach(subscriber);
  }

  function stop(): Promise<void> {
    stopping ??= (async () => {
      note("core shutting down");
      await Promise.all([...sessions.values()].map((s) => s.close()));
      for (const conn of conns) {
        conn.closing = true;
        flush(conn);
      }
      listener.stop();
      if (existsSync(path)) unlinkSync(path);
      unlock();
      note("core stopped");
      finished();
    })();
    return stopping;
  }

  return { stop, stopped };
}

function need(condition: boolean, message: string): asserts condition {
  if (!condition) throw new WispError("bad_request", message);
}

function optionalString(value: unknown): boolean {
  return value === undefined || typeof value === "string";
}

function isDir(path: string): boolean {
  return existsSync(path) && statSync(path).isDirectory();
}

/** Creates the socket's folder private to this user, and refuses one another user owns. */
function claimSocket(path: string) {
  const dir = dirname(path);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (statSync(dir).uid !== process.getuid!()) throw new Error(`${dir} belongs to another user`);
}

async function answers(path: string): Promise<boolean> {
  if (!existsSync(path)) return false;
  try {
    const socket = await Bun.connect({ unix: path, socket: { data() {} } });
    socket.end();
    return true;
  } catch {
    return false;
  }
}
