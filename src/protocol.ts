// The contract between a core and its clients. Types and constants only: no I/O, no imports.
// Messages are JSON, one per line, UTF-8.

export const PROTOCOL = 1;

/** The largest line either side accepts. A peer that sends more is dropped. */
export const MAX_LINE = 4 * 1024 * 1024;

export type SessionId = string;
/** An agent within one session: `a1`, `a2`, … */
export type AgentId = string;
/** A tool call, as the agent names it. */
export type CallId = string;
/** A question waiting for a person's answer. */
export type AskId = string;
/**
 * A subagent the agent started with its Agent (or Task) tool, by the backend's own task id. Unique
 * within the agent. Events the subagent caused carry it as `subagent`.
 */
export type SubagentId = string;

/**
 * Who did something. A person acting from an approved remote device carries `device`, so the log
 * shows which one. A person on the core's own machine has none.
 */
export type Actor =
  | { kind: "user"; name: string; device?: { id: string; name: string } }
  | { kind: "agent"; agent: AgentId }
  | { kind: "core" };

// ── Events: what a session's log holds, in order ────────────────────────────────────────────

export type Event = { seq: number; at: number; by: Actor } & EventBody;

export type EventBody =
  /** `worker`: the agent's tools run on that worker (`offer_worker`), and `cwd` is a path there. */
  /** `worker.reach`: `own` when the worker's device was a guest's when the session was made. */
  | { type: "session_created"; cwd: string; title: string; worker?: { name: string; os: string; device: string; shell?: string; reach?: "own" } }
  /** The title changed: set by a person, or by the core from the first prompt. */
  | { type: "session_titled"; title: string }
  | { type: "agent_added"; agent: AgentId; backend: string }
  | { type: "agent_state"; agent: AgentId; state: AgentState; message?: string }
  /**
   * The model the agent runs on. By a person or the core: a choice, kept for the session and applied
   * again when the agent restarts. By the agent: the chosen id if there is one, else the backend's,
   * with `resolved` naming the backend's id when it differs from `model`. By the agent before any
   * turn: what the backend says a prompt would run with. `name`: the backend's name for `model`.
   */
  | { type: "agent_model"; agent: AgentId; model: string; resolved?: string; name?: string }
  /** The effort chosen for the agent, by a person or the core. `null` is the backend's default. */
  | { type: "agent_effort"; agent: AgentId; effort: string | null }
  /** The permission mode, as chosen (by a person or the core) or as the backend reports it (by the agent). */
  | { type: "agent_mode"; agent: AgentId; mode: string }
  /**
   * The account profile the agent runs under, chosen by a person or the core. `reason` when the core
   * moved it on its own, as when a profile reached its limit.
   */
  | { type: "agent_profile"; agent: AgentId; profile: string; reason?: string }
  /** The backend could not carry the conversation over: the next turn starts without its context. */
  | { type: "agent_fresh"; agent: AgentId; reason: string }
  /**
   * A turn starts. By a person: what they sent, with `queued` when it waited in the queue. By the
   * agent: the backend started a turn on its own, `text` says why.
   */
  | { type: "prompt"; agent: AgentId; text: string; queued?: QueuedId; images?: Image[] }
  /** A prompt sent during a turn waits in the agent's queue. */
  | { type: "prompt_queued"; agent: AgentId; queued: QueuedId; text: string; images?: Image[] }
  /** A queued prompt was taken back before it ran. */
  | { type: "prompt_unqueued"; agent: AgentId; queued: QueuedId }
  /** The session left the default listing (`archived`) or came back to it. */
  | { type: "session_archived"; archived: boolean }
  /**
   * `parent`: the Agent tool call whose subagent wrote it. `subagent`: that subagent, when the
   * backend said which (see `subagent_started`). A client that ignores both shows it flat.
   */
  | { type: "thinking"; agent: AgentId; id: string; text: string; parent?: CallId; subagent?: SubagentId }
  /** `plain` marks text that is not markdown, such as what a slash command printed: its line breaks and indents are kept. */
  | { type: "message"; agent: AgentId; id: string; text: string; plain?: true; parent?: CallId; subagent?: SubagentId }
  | {
      type: "tool_call";
      agent: AgentId;
      call: CallId;
      name: string;
      title: string;
      input: unknown;
      parent?: CallId;
      subagent?: SubagentId;
    }
  | {
      type: "tool_result";
      agent: AgentId;
      call: CallId;
      ok: boolean;
      text: string;
      images?: Image[];
      /** The backend refused to run the call (a permission rule or mode), with no question asked. */
      denied?: { reason?: string };
      /** A file the call edited or wrote, as the backend reports it. Shell commands give none. */
      change?: FileChange;
      /** The subagent whose call this answers, as on its `tool_call`. */
      subagent?: SubagentId;
    }
  | {
      type: "asked";
      agent: AgentId;
      ask: AskId;
      call: CallId;
      title: string;
      choices: Choice[];
      /** The subagent that asks, when it is one: the question still waits for a person. */
      subagent?: SubagentId;
    }
  /**
   * The agent started a subagent. `call`: the Agent tool call that started it. `parent`: the
   * subagent that started it, when nested. `description`: what it was asked to do, at most 200
   * characters. `kind`: its agent type, as "general-purpose". `background`: it runs on after the
   * call returned and can outlive the turn.
   */
  | {
      type: "subagent_started";
      agent: AgentId;
      subagent: SubagentId;
      call?: CallId;
      parent?: SubagentId;
      description: string;
      kind?: string;
      background?: boolean;
    }
  /**
   * A subagent ended. `outcome` "lost" means no end was reported: the agent's process ended, the
   * core stopped, or the turn ended without word of it, and `message` says which. `summary`: its
   * last report, at most 2000 characters. `model`: the model its replies came from.
   */
  | {
      type: "subagent_ended";
      agent: AgentId;
      subagent: SubagentId;
      outcome: SubagentOutcome;
      message?: string;
      summary?: string;
      model?: string;
      usage?: SubagentUsage;
    }
  /**
   * How full the agent's context is, recorded after a turn when the backend tells. `compactAt`: the
   * size at which the backend compacts on its own, absent when it does not or does not say.
   */
  | { type: "agent_context"; agent: AgentId; usedTokens: number; windowTokens: number; compactAt?: number }
  /** The backend compacted the conversation, on its own (`auto`) or because it was asked to. */
  | { type: "compacted"; agent: AgentId; auto: boolean; tokensBefore: number; tokensAfter?: number }
  /** `choice` is null when the question was withdrawn: the turn was cancelled or the agent died. */
  | { type: "answered"; agent: AgentId; ask: AskId; choice: string | null }
  | { type: "cancel_requested"; agent: AgentId }
  | {
      type: "turn_ended";
      agent: AgentId;
      reason: EndReason;
      message?: string;
      usage?: Usage;
      /**
       * The profile whose account answered the turn, by id. Set on every new turn, absent in logs
       * from before. A turn run again after a switch names the profile it ended on.
       */
      profile?: string;
    };

/**
 * `idle`: no process, nothing wrong. `starting` → `ready` ⇄ `working`. `needs_login`: the
 * agent's own sign-in is missing. `message` says what to run. `failed`: it died. `message`
 * says why.
 */
export type AgentState = "idle" | "starting" | "ready" | "working" | "needs_login" | "failed";

export type SubagentOutcome = "completed" | "failed" | "stopped" | "lost";
/** What a subagent used, as the backend counts it: tokens in all, tool calls, and time. */
export type SubagentUsage = { tokens: number; toolUses: number; durationMs: number };

export type EndReason = "completed" | "cancelled" | "refused" | "max_tokens" | "failed";

export type Choice = { id: string; label: string; kind: "allow" | "allow_always" | "reject" };

/**
 * A picture stored beside the log: one a tool produced or one sent with a prompt. `path` is
 * absolute on the core's machine. A client elsewhere asks for its bytes with `read_image`.
 */
export type Image = { path: string; mime: string; width?: number; height?: number };

/**
 * A picture sent with a prompt: its bytes in base64 with their type (PNG, JPEG, GIF or WebP), or
 * a path the core reads, which only a client on the core's machine may send.
 */
export type ImageInput = { mime: string; data: string } | { path: string };

/** The most bytes one picture may have, sent or read. As base64 it still fits in one `MAX_LINE` with room for the text. */
export const MAX_IMAGE_BYTES = 2.5 * 1024 * 1024;

/** One change to a core-owned table of the config file: set or remove a key, or remove a profile. */
export type ConfigEdit =
  | { table: string; key: string; value: boolean | string | number | string[] }
  | { table: string; key: string; unset: true }
  | { table: string; drop: true };

/** The most edits one `set_config` may carry. */
export const MAX_CONFIG_EDITS = 32;

export type Usage = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costUsd?: number;
  durationMs: number;
};

// ── Client → core ───────────────────────────────────────────────────────────────────────────

/**
 * The first line a client sends. Over the encrypted channel a device adds `pair`: the name it
 * gives itself, and either the ticket it pairs with (id and secret in hex) or `commit`, the hex
 * `pairingCommit` of its nonce for pairing by code. A known device's `pair` is ignored.
 */
export type Hello = {
  type: "hello";
  protocol: number;
  client: string;
  pair?: { name: string; ticket?: { id: string; secret: string }; commit?: string };
};

/**
 * Code pairing, after the core's `pair_nonce`: the device reveals the nonce it committed to in its
 * hello. The only line the core reads between the hello and `pending`.
 */
export type PairReveal = { type: "pair_reveal"; nonce: string };

/**
 * Keepalive, at any time after the hello and without an id: the core answers `pong`. `dial()` sends
 * one every 30 s and gives up on a core silent for 75 s, and the core cuts a remote channel silent
 * that long, so a dead connection is noticed at both ends even when no TCP error ever comes.
 */
export type Ping = { type: "ping" };

export type Request = { id: number } & RequestBody;

export type RequestBody =
  /** What the core runs with, for a settings screen. */
  | { type: "core_info" }
  /**
   * Asks Claude Code for the plan limits of `profile`, or of every profile, now. Replies
   * `refreshing` at once. What it learns arrives as `limits`. A profile asked in the last 30 s is
   * not asked again.
   */
  | { type: "refresh_limits"; profile?: string }
  /**
   * Asks a profile's folder again: its models and its account. For after the owner signed in to it
   * with Claude Code. Answers at once, then `profiles` and `core_info` are pushed.
   */
  | { type: "refresh_profile"; profile: string }
  /** Archived sessions are left out unless `archived` is true. */
  | { type: "list_sessions"; archived?: boolean }
  /** `like`: a session whose model, effort and mode the new one starts with. Ignored if it is gone. */
  /** With `worker`, the name of a connected worker: `cwd` is then a path on it, inside its root. */
  | { type: "create_session"; cwd: string; title?: string; like?: SessionId; worker?: string }
  /** Stored events from seq `from` on, then live ones, in order with no gap. The reply follows the stored ones. */
  | { type: "attach"; session: SessionId; from: number }
  | { type: "detach"; session: SessionId }
  | { type: "set_title"; session: SessionId; title: string }
  /** `agent` may be left out while the session has one agent. Replies with the prompt's seq. */
  | { type: "prompt"; session: SessionId; agent?: AgentId; text: string; images?: ImageInput[] }
  /** The bytes of a picture stored beside the session's log, named by its `Image.path`. Replies `image`. */
  | { type: "read_image"; session: SessionId; path: string }
  /**
   * Writes one key of `[agent]`, `[remote]` or a `[profiles.<name>]` table, or removes a profile,
   * keeping the file's comments and order. Checked first. The reload pushes confirm it. `edits`
   * (at most `MAX_CONFIG_EDITS`) is checked whole and written and reloaded once: one refused edit
   * refuses them all.
   */
  | { type: "set_config"; edit: ConfigEdit }
  | { type: "set_config"; edits: ConfigEdit[] }
  | { type: "answer"; session: SessionId; ask: AskId; choice: string }
  | { type: "cancel"; session: SessionId; agent?: AgentId }
  /** Takes a queued prompt back. */
  | { type: "unqueue"; session: SessionId; queued: QueuedId }
  /** Starts the next queued prompt when no turn runs. Cancelling or a failed turn holds the queue. */
  | { type: "run_queue"; session: SessionId; agent?: AgentId }
  /** Files and folders under the session's folder matching `query`, best first. `limit` defaults to 50. */
  | { type: "list_files"; session: SessionId; query: string; limit?: number }
  | { type: "archive_session"; session: SessionId; archived: boolean }
  /** Removes the session's log and files for good. Refused while a turn runs. */
  | { type: "delete_session"; session: SessionId }
  /** What the agent can be set to. Replies `agent_options`. */
  | { type: "agent_options"; session: SessionId; agent?: AgentId }
  /** Sets what is given, for the running process if there is one and for every later start. */
  | {
      type: "configure_agent";
      session: SessionId;
      agent?: AgentId;
      model?: string;
      effort?: string | null;
      mode?: string;
      profile?: string;
    }
  /** Stops every agent and the core. */
  | { type: "shutdown" }
  // Devices. Local connections and approver devices only.
  /** Replies `devices`. */
  | { type: "list_devices" }
  /**
   * Approves a waiting device (`pending`, after comparing codes) or a public key in hex before it
   * ever connects (`key`). `approver` defaults to true from a local connection, false otherwise.
   */
  | { type: "approve_device"; pending?: string; key?: string; name: string; approver?: boolean }
  | { type: "reject_device"; pending: string }
  /** Forgets a device and closes its connections at once. */
  | { type: "revoke_device"; device: string }
  /**
   * From a paired device, about itself only: the core forgets it as `revoke_device` would, and this
   * connection closes once the reply is sent. For a device whose person did not confirm the code,
   * and for "forget this core".
   */
  | { type: "unpair" }
  /** `approver` and `worker` change only from the core's machine. */
  | { type: "set_device"; device: string; name?: string; approver?: boolean; worker?: boolean; reach?: Reach }
  /**
   * A one-use ticket for pairing a device, live five minutes. `approver` as for `approve_device`.
   * `worker`: the device may offer a worker at once. Both only from the core's machine. Replies `ticket`.
   */
  | { type: "create_ticket"; approver?: boolean; worker?: boolean; reach?: Reach }
  /**
   * Tells the paired device `device` of other cores, as `introduced`: at once if it is connected,
   * else when it next connects within ten minutes. The core checks and carries them, nothing more.
   * At most 8 cores. Replies `introduction`.
   */
  | { type: "introduce"; device: string; cores: IntroducedCore[] }
  // Push notifications. A paired remote device only, always about itself. Each replies `push_info`
  // but `push_test`, which replies `push_tested` once every subscription of the device was tried.
  | { type: "push_info" }
  /** Stores a subscription, `PushSubscription.toJSON()`: one with the same endpoint is replaced. */
  | { type: "push_subscribe"; subscription: PushSubscriptionInput }
  /** Removes one subscription of this device, or all of them without `endpoint`. */
  | { type: "push_unsubscribe"; endpoint?: string }
  /** Which kinds of push this device wants. Kinds left out keep their setting. */
  | { type: "push_kinds"; kinds: Partial<PushKinds> }
  | { type: "push_test" }
  // Remote hands. A paired device the core's machine marked `worker` only.
  /** This connection runs tools for worker sessions under `root` until it closes. One per device. */
  /** `shell`: what `run` runs commands in there, said to the model, such as "Windows PowerShell". */
  | { type: "offer_worker"; name: string; os: string; root: string; shell?: string }
  /**
   * The answer to a `work` message. `text` is all the agent sees of it. `change`: what a write or
   * edit did to the file, for the transcript's diff, `file` absolute on the worker.
   */
  | { type: "work_done"; call: string; ok: boolean; text: string; change?: WorkChange };

/** A file a worker's write or edit changed, as hunks in Claude Code's own shape. */
export type WorkChange = { file: string; created: boolean; hunks: Hunk[] };

/** A tool a worker runs, with Claude Code's own input names (file_path, old_string, command...). */
export type WorkTool = "read" | "write" | "edit" | "glob" | "grep" | "run";

/** A connected worker, in `core_info` for local connections and approvers. `device` is its device id. */
export type WorkerInfo = { name: string; os: string; root: string; device: string; shell?: string };

/** What a browser's `PushSubscription.toJSON()` gives, `expirationTime` aside. Keys are base64url. */
export type PushSubscriptionInput = { endpoint: string; keys: { p256dh: string; auth: string } };

/**
 * The kinds of push a device may want, each on by default. `needs_you`: an agent asks for a
 * permission or a plan decision. `limits`: an account reached its limit, or the core switched
 * profiles because of it.
 */
export type PushKinds = { needs_you: boolean; completed: boolean; failed: boolean; limits: boolean };

/**
 * What a push carries, sealed to the subscription so only the browser reads it. `title` is the
 * session's title, or "a session" when `[remote] pushTitles` is false. `core`: the first 8 hex of
 * the core's key. Show it under `tag`, which is the same for every push of one session. Never
 * prompt text, tool input, paths, code or account details.
 */
export type PushPayload = {
  v: 1;
  kind: "needs_you" | "completed" | "failed" | "limit" | "switched" | "test";
  session?: SessionId;
  title: string;
  core: string;
  tag: string;
};

// ── Core → client ───────────────────────────────────────────────────────────────────────────

export type CoreMessage =
  /**
   * The answer to `hello`. `user` is who the core takes this connection to be. `modes`: each
   * backend's permission modes, so a mode id can be shown by name without asking. `local`: the
   * connection is on the core's own machine. Otherwise `device` names the approved device, and
   * paths on the core's machine mean nothing to the client. `home` is the home folder on the core's
   * machine and `cwd` the folder the core started in, the default for a session a client elsewhere
   * creates.
   */
  | {
      type: "welcome";
      protocol: number;
      core: string;
      user: string;
      modes: Record<string, Option[]>;
      profiles: Profile[];
      local: boolean;
      device?: { id: string; name: string };
      /** The core machine's own name (its host name), for a device to keep the core under. */
      name?: string;
      /** A remote device's reach, so a client can shape itself. Absent on the local socket. */
      reach?: Reach;
      home: string;
      cwd: string;
    }
  | { type: "reply"; id: number; result: Result }
  | { type: "error"; id?: number; code: ErrorCode; message: string }
  | { type: "event"; session: SessionId; event: Event }
  /** A session was created or its listing changed. Sent to every client, attached or not. */
  | { type: "session"; session: SessionInfo }
  /** A session was deleted. Sent to every client. */
  | { type: "session_deleted"; session: SessionId }
  /**
   * What a prompt in a new session of `backend` would run with: the `[agent]` settings, else what
   * the backend reports. Sent after `welcome` once known and to every client when it changes.
   */
  | {
      type: "agent_defaults";
      backend: string;
      model?: string;
      resolved?: string;
      modelName?: string;
      effort?: string;
      mode?: string;
      profile: string;
    }
  /** Code pairing, to a device that committed in its hello: the core's nonce, in hex. */
  | { type: "pair_nonce"; nonce: string }
  /**
   * To a device waiting for approval: show this code. The core shows the same one to the owner.
   * `dial()` checks it against the code the device worked out itself.
   */
  | { type: "pending"; code: string; expiresAt: number }
  /** The answer to `ping`. */
  | { type: "pong" }
  /**
   * A worker was offered: to local connections and approver devices, and to the worker's own device.
   * `first`: the device offers for the first time since it was paired. Not sent when the same
   * worker comes back within the grace after a drop.
   */
  | { type: "worker_joined"; name: string; os: string; root: string; device: string; first: boolean }
  /** A worker's link has been gone longer than the grace (ten seconds), to the same peers. */
  | { type: "worker_left"; name: string; device: string }
  /** To a worker whose device offered again from another connection: this one no longer takes work. */
  | { type: "worker_replaced"; message: string }
  /** To a worker: run `tool` in `cwd`, a path under its root, and answer with `work_done` for `call`. */
  | { type: "work"; call: string; cwd: string; tool: WorkTool; input: Record<string, unknown> }
  /** The devices and waiting attempts, to local connections and approver devices whenever they change. */
  | { type: "devices"; devices: Device[]; pending: PendingDevice[] }
  /** A device was just paired, to local connections and approver devices. */
  | { type: "device_paired"; device: Device; how: "ticket" | "code" | "key" }
  /**
   * Other cores an approver told this device of. `by` is the approver device's name, or "this
   * machine". Show them to the person and keep nothing until they agree.
   */
  | { type: "introduced"; by: string; cores: IntroducedCore[] }
  /** The profiles as they stand, sent to every client after the config changed or a profile was asked again. */
  | { type: "profiles"; profiles: Profile[] }
  /** What `core_info` answers, sent to every client after the config changed or a profile was asked again. */
  | ({ type: "core_info" } & CoreInfo)
  /**
   * One profile's usage limits as the backend last reported them, during a turn or asked. Sent to
   * every client. `at`: when they were learned, in ms, to say how old a number is.
   */
  | { type: "limits"; backend: string; profile: string; windows: LimitWindow[]; at?: number }
  /**
   * Text as it is written, never stored. The finished `message` or `thinking` with the same
   * `id` replaces it. A client that attaches mid-block gets only the rest of that block's text.
   */
  | {
      type: "delta";
      session: SessionId;
      agent: AgentId;
      id: string;
      kind: "message" | "thinking";
      text: string;
      parent?: CallId;
      subagent?: SubagentId;
    };

/** `name` is the backend's own, such as `five_hour` or `seven_day`. `resetsAt` is in ms. */
export type LimitWindow = { name: string; usedPercent: number; resetsAt?: number };

export type Result =
  | { type: "done" }
  | { type: "sessions"; sessions: SessionInfo[] }
  | { type: "session"; session: SessionInfo }
  | { type: "prompted"; seq: number }
  /** The prompt waits behind the running turn. `seq` is its `prompt_queued` event. */
  | { type: "queued"; queued: QueuedId; seq: number }
  | { type: "files"; files: FileEntry[] }
  | { type: "image"; mime: string; data: string }
  | { type: "devices"; devices: Device[]; pending: PendingDevice[] }
  | { type: "ticket"; ticket: string; expiresAt: number }
  /**
   * `approve_device` for a key or a waiting device whose key is already paired: nothing changed.
   * `device` is what is stored. Renaming and the approver flag go through `set_device`.
   */
  | { type: "already_paired"; device: { id: string; name: string; approver: boolean } }
  /** `delivered`: the device was connected and has it. Otherwise it is held for its next connection. */
  | { type: "introduction"; delivered: boolean }
  /**
   * Push for this device. `publicKey`: the core's VAPID key, base64url of the uncompressed point,
   * for `applicationServerKey`. `reason` says why push is unavailable. `endpoints`: its subscriptions.
   */
  | { type: "push_info"; available: boolean; reason?: string; publicKey?: string; kinds: PushKinds; endpoints: string[] }
  | { type: "push_tested"; delivered: number; failed: number }
  | { type: "agent_options"; models: ModelOption[]; modes: Option[]; commands: Command[]; profiles: Profile[] }
  | { type: "refreshing" }
  | ({ type: "core_info" } & CoreInfo);

/**
 * An account profile: a backend config folder the owner signed into. `default` has no `dir`.
 * `reason` says why one is not available, with what to do about it.
 */
export type Profile = { id: string; dir?: string; label?: string; available: boolean; reason?: string; account?: Account };

/**
 * The account a profile is signed into, as the backend itself reports it. Absent when not signed
 * in. Private to the owner: sent only to clients on the local socket, never logged.
 */
export type Account = { email?: string; organization?: string; plan?: string; provider?: string };

/** What the core runs with, for a settings screen. Read only. */
export type CoreInfo = {
  /** The latest limits per backend and profile, as the `limits` messages gave them. */
  limits?: { backend: string; profile: string; windows: LimitWindow[]; at?: number }[];
  core: string;
  data: string;
  socket: string;
  /** The config file the core reads and watches, absolute, and whether it exists now. */
  config?: string;
  configExists?: boolean;
  allowBypass: boolean;
  keepApiKey: boolean;
  /** The `[agent]` settings in force. `switchOrder` is the order the core would switch in. */
  defaults: { model?: string; effort?: string | null; mode?: string; profile?: string; switchOnLimit: boolean; switchOrder: string[] };
  profiles: Profile[];
  /** Connected workers, absent when none. Local connections and approvers only. */
  workers?: WorkerInfo[];
  /**
   * `[remote]`: where the encrypted listener is asked to listen, whether it does, and the core's
   * public key a device pins, once the listener first started. `problem` says why it does not
   * listen, a bad key or device file included.
   */
  remote?: {
    listen?: string;
    listening: boolean;
    /** Where the listener is bound, as `host:port`: a wildcard host stays a wildcard. */
    address?: string;
    /**
     * Where a device dials the listener, as a ticket gives it: ws:// URLs, one per interface for a
     * wildcard bind, at most 4. The relay is `relay.url`, a device dials it at `/c/<key>`.
     */
    addresses?: string[];
    key?: string;
    problem?: string;
    showEmail: boolean;
    /** `[remote] relay`, whether the core holds its control connection now, and why not. */
    relay?: { url: string; connected: boolean; problem?: string };
  };
};

/** A slash command the backend takes as a prompt, `name` without the slash. `argumentHint` such as `<file>`. */
export type Command = { name: string; description: string; argumentHint?: string };

/** `id` is what to send back. `name` and `description` are the backend's words, for a person. */
export type Option = { id: string; name: string; description: string };

/** `efforts`: the levels this model takes, empty when it has none. `resolved`: the model id it stands for, when `id` is an alias. */
/**
 * `overflow`: the backend lists it below its main choices. `badge`: a program it is offered under
 * ("CVP: Defense Access"). `note`: a short remark such as "Leaves Dec 17". `program`: offered only
 * through a program.
 */
export type ModelOption = Option & {
  efforts: string[];
  resolved?: string;
  overflow?: boolean;
  badge?: string;
  note?: string;
  program?: boolean;
};

export type SessionInfo = {
  id: SessionId;
  cwd: string;
  title: string;
  createdAt: number;
  /** When its last event was recorded. */
  updatedAt: number;
  /** `waiting`: it has a question open for a person. `model`, `effort` and `mode` are the latest recorded, absent when unknown. */
  agents: {
    agent: AgentId;
    backend: string;
    state: AgentState;
    waiting: boolean;
    model?: string;
    /** The backend's id for `model`, when it differs. */
    resolved?: string;
    /** The backend's name for `model`, when known. */
    modelName?: string;
    effort?: string;
    mode?: string;
    profile?: string;
    /** Prompts waiting in its queue, absent when none. */
    queued?: number;
  }[];
  /** Present and true when archived. */
  archived?: true;
  /** The worker its tools run on, by name, when it has one. */
  worker?: string;
  /** Files edited or written by its agents so far, absent when none. */
  changed?: { files: number; added: number; removed: number };
};

export type QueuedId = string;

/** A path relative to the session's folder, with `/` between parts. */
export type FileEntry = { path: string; dir: boolean };

/** Lines as in a unified diff: a first character of ` `, `-` or `+`, then the line. */
export type Hunk = { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] };

/** `path` is relative to the session's folder when inside it. `hunks` absent when the backend gave none. */
export type FileChange = { path: string; added: number; removed: number; hunks?: Hunk[] };

/**
 * A core as an introduction gives it. `key`: its static public key, 64 lowercase hex. `addresses`:
 * at most 4 ws:// or wss:// URLs, as a ticket carries. `relay`: the wss:// relay it is reached through.
 * `name`: at most 40 printable characters.
 */
export type IntroducedCore = { name: string; key: string; addresses?: string[]; relay?: string };

/** A device approved to reach the core. `id` is short, `key` its static public key in hex. */
export type Device = { id: string; key: string; name: string; added: number; lastSeen?: number; approver: boolean; worker?: true; reach?: Reach; connected: boolean };

/**
 * What a paired device may touch. `all`: every session, as the owner's own devices. `own`: only
 * sessions bound to a worker this same device offers, for a machine lent by someone else. Set by
 * the core's machine only. A worker ticket makes `own` devices unless it says `all`.
 */
export type Reach = "all" | "own";

/** A device that completed the handshake and waits. `code` is what it shows. `address` is where it came from. */
export type PendingDevice = { pending: string; device: string; key: string; name?: string; code: string; address: string; at: number; expiresAt: number };

export type ErrorCode =
  | "bad_request"
  | "unsupported"
  | "unknown_session"
  | "unknown_agent"
  | "unknown_ask"
  | "turn_running"
  | "no_turn"
  | "shutting_down"
  /** A message over `MAX_LINE`, or a picture over `MAX_IMAGE_BYTES`. */
  | "too_large"
  /** Only a client on the core's own machine may do this. */
  | "local_only"
  /** An `attach` whose replay a later attach, a detach or the session's end cut short. */
  | "cancelled"
  /** This connection may not do this: a device not yet approved, or one that is not an approver. */
  | "forbidden"
  | "internal";
