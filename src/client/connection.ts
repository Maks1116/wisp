import { closeSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import {
  MAX_LINE,
  PROTOCOL,
  type CoreMessage,
  type ErrorCode,
  type LimitWindow,
  type RequestBody,
  type Result,
} from "../protocol.ts";
import { buildId } from "../build.ts";

export type Update = Extract<CoreMessage, { type: "event" | "delta" }>;
/**
 * Pushed to every client: a session's summary changed or it was deleted, the limits or settings
 * changed. An `error` with no `id` answers no request, as a line the core would not read.
 */
export type Status = Extract<
  CoreMessage,
  { type: "session" | "session_deleted" | "limits" | "agent_defaults" | "profiles" | "core_info" | "error" | "devices" | "device_paired" }
>;
export type AgentDefaults = Extract<CoreMessage, { type: "agent_defaults" }>;
type Welcome = Extract<CoreMessage, { type: "welcome" }>;

type ResultFor<T extends RequestBody["type"]> = T extends "list_sessions"
  ? Extract<Result, { type: "sessions" }>
  : T extends "create_session"
    ? Extract<Result, { type: "session" }>
    : T extends "prompt"
      ? Extract<Result, { type: "prompted" | "queued" }>
      : T extends "agent_options"
        ? Extract<Result, { type: "agent_options" }>
        : T extends "list_files"
          ? Extract<Result, { type: "files" }>
          : T extends "core_info"
            ? Extract<Result, { type: "core_info" }>
            : T extends "read_image"
              ? Extract<Result, { type: "image" }>
              : Extract<Result, { type: "done" }>;

export class CoreError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/**
 * One end of a line stream to a core: each `send` is one whole JSON line, without its newline.
 * `greeted`: the transport sent the hello itself, as the encrypted channel does.
 */
export type Lines = { send(line: string): void; close(): void; greeted?: boolean };

/** The core does not know this device: it was never paired, or it was revoked. Dialling again will not help. */
export class Unpaired extends Error {}

/**
 * Opens a line stream to a core and calls `line` with each whole line it receives, then `closed`
 * once. The Unix socket is one. A remote transport only has to offer the same.
 */
export type Dial = (on: { line(line: string): void; closed(): void }) => Promise<Lines>;

export type Connection = {
  welcome: Welcome;
  /** This client's build (`buildId()`). Differs from `welcome.core` when the core runs other code. */
  build: string;
  request<T extends RequestBody>(body: T): Promise<ResultFor<T["type"]>>;
  /** Events and deltas in the order the core sent them. One reader. */
  updates: AsyncIterable<Update>;
  /** `session` and `limits` pushes in the order the core sent them. One reader. */
  status: AsyncIterable<Status>;
  /** The latest limits per backend, from whichever profile reported last. Kept current whether or not `status` is read. */
  limits: Record<string, LimitWindow[]>;
  /** The latest limits per profile. */
  profileLimits: Record<string, LimitWindow[]>;
  /** What a prompt in a new session would run with, per backend, once the core knows. */
  agentDefaults: Record<string, AgentDefaults>;
  close(): void;
  closed: Promise<void>;
};

export async function connect(to: string | Dial, client = "wisp"): Promise<Connection> {
  const pending = new Map<number, { resolve(r: Result): void; reject(e: Error): void }>();
  const updates = stream<Update>();
  const status = stream<Status>();
  const limits: Record<string, LimitWindow[]> = {};
  const profileLimits: Record<string, LimitWindow[]> = {};
  const agentDefaults: Record<string, AgentDefaults> = {};
  let ended = false;
  let welcomed = false;
  let nextId = 1;
  let greet!: { resolve(w: Welcome): void; reject(e: Error): void };
  const greeting = new Promise<Welcome>((resolve, reject) => (greet = { resolve, reject }));
  let onClosed!: () => void;
  const closed = new Promise<void>((r) => (onClosed = r));

  function receive(message: CoreMessage) {
    if (message.type === "welcome") {
      welcomed = true;
      return greet.resolve(message);
    }
    if (message.type === "reply" || (message.type === "error" && message.id !== undefined)) {
      const waiter = pending.get(message.id!);
      pending.delete(message.id!);
      if (message.type === "reply") waiter?.resolve(message.result);
      else waiter?.reject(new CoreError(message.code, message.message));
      return;
    }
    if (message.type === "error" && !welcomed) return greet.reject(new CoreError(message.code, message.message));
    if (message.type === "pending" && !welcomed) return greet.reject(new Unpaired("the core does not know this device: it waits to be approved"));
    if (message.type === "limits") {
      limits[message.backend] = message.windows;
      profileLimits[message.profile] = message.windows;
    }
    if (message.type === "agent_defaults") agentDefaults[message.backend] = message;
    if (message.type === "event" || message.type === "delta") updates.push(message);
    else status.push(message as Status);
  }

  function end() {
    if (ended) return;
    ended = true;
    const error = new CoreError("internal", "the connection to the core closed");
    greet.reject(error);
    for (const waiter of pending.values()) waiter.reject(error);
    pending.clear();
    updates.end();
    status.end();
    onClosed();
  }

  const dial = typeof to === "string" ? unixSocket(to) : to;
  const lines = await dial({ line: (line) => receive(JSON.parse(line)), closed: end });
  if (!lines.greeted) lines.send(JSON.stringify({ type: "hello", protocol: PROTOCOL, client }));
  const welcome = await greeting.catch((error: Error) => {
    lines.close();
    throw error;
  });

  return {
    welcome,
    build: buildId(),
    request(body) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        if (ended) return reject(new CoreError("internal", "the connection to the core closed"));
        const line = JSON.stringify({ ...body, id });
        // The core cannot say which request a line it would not read was: refuse it here instead.
        if (Buffer.byteLength(line) > MAX_LINE) return reject(new CoreError("too_large", `a message may be at most ${MAX_LINE} bytes`));
        pending.set(id, { resolve: resolve as (r: Result) => void, reject });
        lines.send(line);
      });
    },
    updates,
    status,
    limits,
    profileLimits,
    agentDefaults,
    close: () => lines.close(),
    closed,
  };
}

/** Whole lines over the core's Unix socket, written in order however slowly the socket drains. */
export function unixSocket(path: string): Dial {
  return async (on) => {
    const decoder = new TextDecoder();
    const output: Buffer[] = [];
    let input = "";
    const flush = () => {
      while (output.length) {
        const head = output[0]!;
        const written = Math.max(socket.write(head), 0);
        if (written < head.length) return void (output[0] = head.subarray(written));
        output.shift();
      }
    };
    const socket = await Bun.connect({
      unix: path,
      socket: {
        data(_, chunk) {
          input += decoder.decode(chunk, { stream: true });
          let nl: number;
          while ((nl = input.indexOf("\n")) !== -1) {
            const line = input.slice(0, nl);
            input = input.slice(nl + 1);
            on.line(line);
          }
          if (input.length > MAX_LINE) socket.end();
        },
        drain: flush,
        close: on.closed,
        error: on.closed,
      },
    });
    return {
      send(line) {
        output.push(Buffer.from(line + "\n"));
        if (output.length === 1) flush();
      },
      close: () => socket.end(),
    };
  };
}

/** Connects, or starts a core in the background (stderr to `<data>/core.log`) and waits for it. */
export async function connectOrStart(path: string, data: string, command: string[], client = "wisp"): Promise<Connection> {
  try {
    return await connect(path, client);
  } catch (error) {
    if (error instanceof CoreError) throw error;
  }
  mkdirSync(data, { recursive: true, mode: 0o700 });
  const log = openSync(join(data, "core.log"), "a", 0o600);
  Bun.spawn(command, { stdio: ["ignore", "ignore", log], detached: true }).unref();
  closeSync(log);
  for (let waited = 0; ; waited += 50) {
    await Bun.sleep(50);
    try {
      return await connect(path, client);
    } catch (error) {
      if (error instanceof CoreError || waited > 10_000)
        throw new Error(`the core did not start (see ${join(data, "core.log")})`, { cause: error });
    }
  }
}

function stream<T>(): AsyncIterable<T> & { push(item: T): void; end(): void } {
  const items: T[] = [];
  let ended = false;
  let wake: (() => void) | undefined;
  return {
    push(item) {
      items.push(item);
      wake?.();
    },
    end() {
      ended = true;
      wake?.();
    },
    async *[Symbol.asyncIterator]() {
      while (true) {
        if (items.length) yield items.shift()!;
        else if (ended) return;
        else await new Promise<void>((r) => (wake = r));
      }
    },
  };
}
