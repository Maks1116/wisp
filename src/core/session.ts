import { hideEmails } from "../wire/text.ts";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  Actor,
  AgentId,
  AgentState,
  AskId,
  CallId,
  Choice,
  CoreMessage,
  ErrorCode,
  Event,
  EventBody,
  Image,
  LimitWindow,
  Profile,
  QueuedId,
  SessionId,
  SessionInfo,
} from "../protocol.ts";
import type { AgentChoice, Baseline, Driver, DriverFactory, DriverOutput } from "./driver.ts";
import { openLog, type Log } from "./log.ts";
import type { ProfileSpec } from "./profiles.ts";

export class WispError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export type Subscriber = (message: CoreMessage) => void;

type Agent = {
  id: AgentId;
  backend: string;
  state: AgentState;
  model?: string;
  resolved?: string;
  modelName?: string;
  effort?: string;
  mode?: string;
  /** What a person or the core chose, replayed from the log and applied at every start. */
  chosen: AgentChoice;
  turn: boolean;
  profile?: string;
  /** The prompt of the running or last turn, to run it again under another profile. */
  last?: { by: Actor; text: string; queued?: QueuedId; images?: Image[] };
  /** Profiles this prompt has tried, and whether the running turn hit its profile's limit. */
  tried: Set<string>;
  limitHit: boolean;
  /** The last context recorded, to skip a repeat. */
  context?: string;
  /** Prompts sent during a turn, oldest first, with who sent them. */
  queue: { queued: QueuedId; text: string; by: Actor; images?: Image[] }[];
  asks: Map<AskId, Choice[]>;
  /** Text streamed for blocks whose finished event has not come yet, by delta id. */
  partial: Map<string, { kind: "message" | "thinking"; text: string; parent?: CallId }>;
  driver?: Driver;
};

export type SessionHooks = {
  data: string;
  makeDriver: DriverFactory;
  note(line: string): void;
  /** Called once per tick in which the session's `SessionInfo` changed beyond `updatedAt`. */
  changed?(session: Session): void;
  /** Every event as it is recorded, after the subscribers had it. */
  recorded?(session: Session, event: Event): void;
  /** An account reached its limit during a turn of this session. */
  limited?(session: Session): void;
  limits?(backend: string, profile: string, windows: LimitWindow[]): void;
  /**
   * Account profiles. `limited`: profiles known to be at their limit, with when they reset (null
   * when not said), shared by every session of the core.
   */
  profiles?: {
    list(): Profile[];
    /** A profile's folder by id, kept for one removed from the config since. */
    spec(id: string): ProfileSpec | undefined;
    order: string[];
    switchOnLimit: boolean;
    limited: Map<string, number | null>;
  };
  /** Recorded by the core for the agent of every new session. */
  defaults?: AgentChoice;
};

const CORE: Actor = { kind: "core" };

export class Session {
  readonly agents = new Map<AgentId, Agent>();
  private readonly subscribers = new Set<Subscriber>();
  private cwd = "";
  private title = "";
  /** Who gave the current title: a person (at creation or later) is never overridden. */
  private titledBy: "none" | "person" | "core" | "agent" = "none";
  private closed = false;
  private archived = false;
  private readonly changedFiles = new Set<string>();
  private added = 0;
  private removed = 0;
  private shape = "";
  private dirty = false;

  private constructor(
    readonly id: SessionId,
    private readonly log: Log,
    private readonly hooks: SessionHooks,
  ) {
    for (const event of log.events) this.track(event);
  }

  /** An empty `title` means none: the first prompt will give one. */
  /**
   * `like`: choices copied from another session, recorded by `by`. The config defaults fill what
   * it leaves out, recorded by the core.
   */
  static create(id: SessionId, cwd: string, title: string, by: Actor, hooks: SessionHooks, like: AgentChoice = {}): Session {
    const session = new Session(id, openLog(logPath(hooks.data, id)), hooks);
    session.record(by, { type: "session_created", cwd, title });
    session.record(CORE, { type: "agent_added", agent: "a1", backend: "claude" });
    const defaults = hooks.defaults ?? {};
    const who = (key: keyof AgentChoice) => (like[key] ? by : CORE);
    const model = like.model || defaults.model;
    const effort = like.effort || defaults.effort;
    const mode = like.mode || defaults.mode;
    const profile = like.profile || defaults.profile;
    if (model) session.record(who("model"), { type: "agent_model", agent: "a1", model });
    if (effort) session.record(who("effort"), { type: "agent_effort", agent: "a1", effort });
    if (mode) session.record(who("mode"), { type: "agent_mode", agent: "a1", mode });
    if (profile) session.record(who("profile"), { type: "agent_profile", agent: "a1", profile });
    return session;
  }

  /**
   * Records what the backend says a prompt would run with, for each agent that has not run yet:
   * the model in force with its id and name, and the mode when none was chosen. By the agent, so
   * none of it becomes a choice.
   */
  fill(baseline: Baseline): void {
    if (this.closed) return;
    for (const agent of this.agents.values()) {
      if (agent.turn || agent.state !== "idle") continue;
      const model = agent.chosen.model ?? agent.model ?? baseline.model;
      const entry = baseline.models.find((m) => m.id === model);
      if (model !== agent.model || entry?.resolved !== agent.resolved || entry?.name !== agent.modelName)
        this.record(
          { kind: "agent", agent: agent.id },
          { type: "agent_model", agent: agent.id, model, ...(entry?.resolved ? { resolved: entry.resolved } : {}), ...(entry?.name ? { name: entry.name } : {}) },
        );
      if (agent.mode === undefined && baseline.mode) this.record({ kind: "agent", agent: agent.id }, { type: "agent_mode", agent: agent.id, mode: baseline.mode });
    }
  }

  /** The profile of the session's first agent. */
  profileOf(): string {
    return this.agents.values().next().value?.profile ?? "default";
  }

  /** What was chosen for the session's first agent, to start another session like it. */
  choices(): AgentChoice {
    const agent = this.agents.values().next().value;
    return agent ? { ...agent.chosen } : {};
  }

  /** Opens a stored session and closes whatever the core that wrote it left running. */
  static open(id: SessionId, hooks: SessionHooks): Session {
    const session = new Session(id, openLog(logPath(hooks.data, id)), hooks);
    session.settle("the core stopped before this turn ended");
    return session;
  }

  get events(): readonly Event[] {
    return this.log.events;
  }

  info(): SessionInfo {
    const events = this.log.events;
    return {
      id: this.id,
      cwd: this.cwd,
      title: this.title,
      createdAt: events[0]?.at ?? 0,
      updatedAt: events.at(-1)?.at ?? 0,
      agents: [...this.agents.values()].map((a) => ({
        agent: a.id,
        backend: a.backend,
        state: a.state,
        waiting: a.asks.size > 0,
        ...(a.model ? { model: a.model } : {}),
        ...(a.resolved ? { resolved: a.resolved } : {}),
        ...(a.modelName ? { modelName: a.modelName } : {}),
        ...(a.effort ? { effort: a.effort } : {}),
        ...(a.mode ? { mode: a.mode } : {}),
        profile: a.profile ?? "default",
        ...(a.queue.length ? { queued: a.queue.length } : {}),
      })),
      ...(this.archived ? { archived: true as const } : {}),
      ...(this.changedFiles.size ? { changed: { files: this.changedFiles.size, added: this.added, removed: this.removed } } : {}),
    };
  }

  /** Replays stored events from `from`, then sends live ones. Both happen in one tick, so nothing falls between. */
  attach(subscriber: Subscriber, from: number): void {
    this.checkFrom(from);
    for (const event of this.log.events.slice(from)) subscriber({ type: "event", session: this.id, event });
    this.subscribers.add(subscriber);
  }

  /** Adds a subscriber that reads the stored events itself, as a paced `feed` does. */
  subscribe(subscriber: Subscriber): void {
    this.subscribers.add(subscriber);
  }

  checkFrom(from: number): void {
    if (!Number.isInteger(from) || from < 0 || from > this.log.events.length)
      throw new WispError("bad_request", `from must be 0..${this.log.events.length}`);
  }

  detach(subscriber: Subscriber): void {
    this.subscribers.delete(subscriber);
  }

  /** Starts a turn now. Refused while one runs: `send` queues instead. */
  prompt(by: Actor, agentId: AgentId | undefined, text: string, images?: Image[]): number {
    const agent = this.agent(agentId);
    if (agent.turn) throw new WispError("turn_running", `${agent.id} is still working`);
    return this.start(agent, by, text, images);
  }

  /** Starts a turn now, or queues the prompt behind the running one. */
  send(
    by: Actor,
    agentId: AgentId | undefined,
    text: string,
    images?: Image[],
  ): { type: "prompted"; seq: number } | { type: "queued"; queued: QueuedId; seq: number } {
    const agent = this.agent(agentId);
    if (!agent.turn) return { type: "prompted", seq: this.start(agent, by, text, images) };
    const queued = crypto.randomUUID().slice(0, 8);
    const event = this.record(by, { type: "prompt_queued", agent: agent.id, queued, text, ...(images?.length ? { images } : {}) });
    return { type: "queued", queued, seq: event.seq };
  }

  unqueue(by: Actor, queued: QueuedId): void {
    const agent = [...this.agents.values()].find((a) => a.queue.some((p) => p.queued === queued));
    if (!agent) throw new WispError("bad_request", `no queued prompt ${queued}`);
    this.record(by, { type: "prompt_unqueued", agent: agent.id, queued });
  }

  /** Starts the next queued prompt if no turn runs. A turn that ends any way but completed holds the queue. */
  runQueue(agentId: AgentId | undefined): void {
    const agent = this.agent(agentId);
    const next = agent.queue[0];
    if (!agent.turn && next) this.start(agent, next.by, next.text, next.images, next.queued);
  }

  archive(by: Actor, archived: boolean): void {
    if (archived !== this.archived) this.record(by, { type: "session_archived", archived });
  }

  /**
   * What a push may say of this session: its title only when a person gave it or the agent wrote
   * it as a summary. A title the core took from the first line of a prompt is prompt text, so then
   * only the folder is given.
   */
  get pushable(): { title?: string; cwd: string } {
    return { ...(this.titledBy === "person" || this.titledBy === "agent" ? { title: this.title } : {}), cwd: this.cwd };
  }

  get busy(): boolean {
    return [...this.agents.values()].some((a) => a.turn);
  }

  private start(agent: Agent, by: Actor, text: string, images?: Image[], queued?: QueuedId, retry = false): number {
    if (!retry) agent.tried = new Set([agent.profile ?? "default"]);
    agent.last = { by, text, queued, images };
    agent.limitHit = false;
    const event = this.record(by, { type: "prompt", agent: agent.id, text, ...(queued ? { queued } : {}), ...(images?.length ? { images } : {}) });
    const title = titleFrom(text);
    if (this.titledBy === "none" && title) this.record(CORE, { type: "session_titled", title });
    agent.driver ??= this.startDriver(agent);
    agent.driver.prompt(text, images);
    return event.seq;
  }

  /** After a completed turn the next queued prompt starts, once the driver has finished its report. */
  private release(agent: Agent): void {
    queueMicrotask(() => {
      const next = agent.queue[0];
      if (!this.closed && !agent.turn && next) this.start(agent, next.by, next.text, next.images, next.queued);
    });
  }

  setTitle(by: Actor, text: string): void {
    const title = titleFrom(text);
    if (!title) throw new WispError("bad_request", "a title needs some text");
    this.record(by, { type: "session_titled", title });
  }

  answer(by: Actor, ask: AskId, choice: string): void {
    const agent = [...this.agents.values()].find((a) => a.asks.has(ask));
    if (!agent) throw new WispError("unknown_ask", `no open question ${ask}`);
    if (!agent.asks.get(ask)!.some((c) => c.id === choice))
      throw new WispError("bad_request", `${choice} is not a choice of ${ask}`);
    this.record(by, { type: "answered", agent: agent.id, ask, choice });
    agent.driver?.answer(ask, choice);
  }

  cancel(by: Actor, agentId: AgentId | undefined): void {
    const agent = this.agent(agentId);
    if (!agent.turn) throw new WispError("no_turn", `${agent.id} has no turn running`);
    this.record(by, { type: "cancel_requested", agent: agent.id });
    for (const ask of agent.asks.keys()) this.record(by, { type: "answered", agent: agent.id, ask, choice: null });
    agent.driver?.cancel();
  }

  /** Asks the agent's backend what it can be set to. Starts no model turn. */
  async options(agentId: AgentId | undefined): Promise<Awaited<ReturnType<Driver["options"]>>> {
    const agent = this.agent(agentId);
    agent.driver ??= this.startDriver(agent);
    return agent.driver.options().catch((error) => {
      throw new WispError("unsupported", error instanceof Error ? error.message : String(error));
    });
  }

  /**
   * Applies a choice now if the agent runs and at every later start. Model and effort wait for the
   * turn to end: the backend would switch partway through it.
   */
  async configure(by: Actor, agentId: AgentId | undefined, change: AgentChoice): Promise<void> {
    const agent = this.agent(agentId);
    if (agent.turn && (change.model !== undefined || change.effort !== undefined || change.profile !== undefined))
      throw new WispError("turn_running", `${agent.id} is still working: change the model, effort or profile after the turn`);
    if (change.profile !== undefined && this.hooks.profiles && !this.hooks.profiles.list().some((p) => p.id === change.profile))
      throw new WispError("bad_request", `no profile ${change.profile}`);
    agent.driver ??= this.startDriver(agent);
    const applied = await agent.driver.configure(change).catch((error) => {
      throw new WispError("bad_request", error instanceof Error ? error.message : String(error));
    });
    if (this.closed) return;
    if (applied.model !== undefined && applied.model !== agent.chosen.model)
      this.record(by, { type: "agent_model", agent: agent.id, model: applied.model });
    if (applied.effort !== undefined && applied.effort !== agent.chosen.effort)
      this.record(by, { type: "agent_effort", agent: agent.id, effort: applied.effort });
    if (applied.mode !== undefined && (applied.mode !== agent.mode || agent.chosen.mode === undefined))
      this.record(by, { type: "agent_mode", agent: agent.id, mode: applied.mode });
    if (applied.profile !== undefined && applied.profile !== agent.profile)
      this.record(by, { type: "agent_profile", agent: agent.id, profile: applied.profile });
  }

  /**
   * After a turn that failed on its profile's limit: the next profile in order that this prompt has
   * not tried, that is available and not known to be at its limit, or undefined.
   */
  private nextProfile(agent: Agent): string | undefined {
    const profiles = this.hooks.profiles;
    if (!profiles?.switchOnLimit) return undefined;
    const now = Date.now();
    const available = new Set(profiles.list().filter((p) => p.available).map((p) => p.id));
    return profiles.order.find((id) => {
      const resets = profiles.limited.get(id);
      const out = resets === null || (resets !== undefined && resets > now);
      return !agent.tried.has(id) && available.has(id) && !out;
    });
  }

  /** Moves the agent to `profile` and runs the prompt that hit the limit again, once. */
  private async switchProfile(agent: Agent, profile: string, from: string): Promise<void> {
    agent.tried.add(profile);
    try {
      await agent.driver!.configure({ profile });
    } catch (error) {
      this.hooks.note(`${this.id} ${agent.id} could not move to ${profile}: ${error}`);
      return;
    }
    if (this.closed) return;
    this.record(CORE, { type: "agent_profile", agent: agent.id, profile, reason: `${from} reached its limit` });
    const last = agent.last;
    if (last && !agent.turn) this.start(agent, last.by, last.text, last.images, undefined, true);
  }

  /** The failure to record when switching is on and no profile is left. */
  private allOut(): string {
    const resets = [...(this.hooks.profiles?.limited.values() ?? [])].filter((t): t is number => typeof t === "number").sort((a, b) => a - b);
    return `Every profile is at its limit.${resets.length ? ` The earliest resets at ${new Date(resets[0]!).toISOString()}.` : ""}`;
  }

  async close(): Promise<void> {
    const drivers = [...this.agents.values()].flatMap((a) => (a.driver ? [a.driver] : []));
    await Promise.all(drivers.map((d) => d.stop()));
    this.settle("the core shut down during this turn");
    this.closed = true;
    this.subscribers.clear();
    this.log.close();
  }

  private agent(id: AgentId | undefined): Agent {
    if (id === undefined) {
      if (this.agents.size !== 1) throw new WispError("bad_request", "this session has several agents: name one");
      return this.agents.values().next().value!;
    }
    const agent = this.agents.get(id);
    if (!agent) throw new WispError("unknown_agent", `no agent ${id}`);
    return agent;
  }

  private startDriver(agent: Agent): Driver {
    const sidecar = sidecarPath(this.hooks.data, this.id);
    const resumes: Record<AgentId, string> = existsSync(sidecar) ? JSON.parse(readFileSync(sidecar, "utf8")) : {};
    return this.hooks.makeDriver(agent.backend, {
      session: this.id,
      agent: agent.id,
      cwd: this.cwd,
      blobs: join(this.hooks.data, "blobs", this.id),
      resume: resumes[agent.id],
      chosen: { ...agent.chosen },
      remember: (resume) => {
        if (this.closed || resumes[agent.id] === resume) return;
        resumes[agent.id] = resume;
        writeFileSync(sidecar, JSON.stringify(resumes), { mode: 0o600 });
      },
      emit: (out) => this.fromDriver(agent, out),
      profileSpec: (id) => this.hooks.profiles?.spec(id),
    });
  }

  private fromDriver(agent: Agent, out: DriverOutput): void {
    if (this.closed) return;
    if (out.type === "limits") return this.hooks.limits?.(agent.backend, agent.profile ?? "default", out.windows);
    if (out.type === "limit_status") {
      const profile = agent.profile ?? "default";
      if (out.rejected) this.hooks.profiles?.limited.set(profile, out.resetsAt ?? null);
      else this.hooks.profiles?.limited.delete(profile);
      if (out.rejected && agent.turn && !agent.limitHit) {
        agent.limitHit = true;
        this.hooks.limited?.(this);
      }
      return;
    }
    if (out.type === "fresh") {
      this.record({ kind: "agent", agent: agent.id }, { type: "agent_fresh", agent: agent.id, reason: out.reason });
      return;
    }
    if (out.type === "title") {
      const title = titleFrom(out.title);
      if (title && title !== this.title && this.titledBy !== "person")
        this.record({ kind: "agent", agent: agent.id }, { type: "session_titled", title });
      return;
    }
    if (out.type === "delta") {
      const partial = agent.partial.get(out.id) ?? { kind: out.kind, text: "", parent: out.parent };
      partial.text += out.text;
      agent.partial.set(out.id, partial);
      const message: CoreMessage = { ...out, session: this.id, agent: agent.id };
      for (const subscriber of this.subscribers) subscriber(message);
      return;
    }
    if (out.type === "turn_ended") {
      if (!agent.turn) return;
      if (agent.limitHit && out.reason === "failed" && this.hooks.profiles?.switchOnLimit) {
        const from = agent.profile ?? "default";
        const next = this.nextProfile(agent);
        if (next) {
          this.endTurn(agent, { kind: "agent", agent: agent.id }, out);
          void this.switchProfile(agent, next, from);
        } else this.endTurn(agent, CORE, { ...out, message: this.allOut() });
        return;
      }
      this.endTurn(agent, { kind: "agent", agent: agent.id }, out);
      if (out.reason === "completed") this.release(agent);
      return;
    }
    if (out.type === "agent_state" && !isRunning(out.state)) {
      if (agent.turn) this.endTurn(agent, CORE, { type: "turn_ended", reason: "failed", message: out.message });
      this.closeAsks(agent);
    }
    if (out.type === "woke") {
      if (!agent.turn) this.record({ kind: "agent", agent: agent.id }, { type: "prompt", agent: agent.id, text: out.text });
      return;
    }
    if (out.type === "agent_model") {
      // The model stays as chosen, or as the backend first said. What it runs goes beside it.
      const model = agent.chosen.model ?? agent.model ?? out.model;
      const resolved = out.resolved ?? (out.model !== model ? out.model : undefined);
      if (model === agent.model && resolved === agent.resolved) return;
      const name = model === agent.model ? agent.modelName : undefined;
      return void this.record(
        { kind: "agent", agent: agent.id },
        { type: "agent_model", agent: agent.id, model, ...(resolved ? { resolved } : {}), ...(name ? { name } : {}) },
      );
    }
    if (out.type === "agent_mode" && out.mode === agent.mode) return;
    if (out.type === "agent_context") {
      const shape = `${out.usedTokens} ${out.windowTokens} ${out.compactAt ?? ""}`;
      if (shape === agent.context) return;
      agent.context = shape;
    }
    this.record({ kind: "agent", agent: agent.id }, { ...out, agent: agent.id } as EventBody);
  }

  /** Records what streamed without a finished block, withdraws open questions, then ends the turn. */
  private endTurn(agent: Agent, by: Actor, end: Omit<Extract<EventBody, { type: "turn_ended" }>, "agent">): void {
    for (const [id, { kind, text, parent }] of agent.partial)
      if (text) this.record({ kind: "agent", agent: agent.id }, { type: kind, agent: agent.id, id, text, parent });
    agent.partial.clear();
    this.closeAsks(agent);
    this.record(by, { ...end, agent: agent.id, profile: agent.profile ?? "default" });
  }

  private closeAsks(agent: Agent): void {
    for (const ask of agent.asks.keys()) this.record(CORE, { type: "answered", agent: agent.id, ask, choice: null });
  }

  /** Records the events that close open questions, turns and running states. */
  private settle(why: string): void {
    for (const agent of this.agents.values()) {
      if (agent.turn) this.endTurn(agent, CORE, { type: "turn_ended", reason: "failed", message: why });
      this.closeAsks(agent);
      if (isRunning(agent.state)) this.record(CORE, { type: "agent_state", agent: agent.id, state: "idle" });
    }
  }

  /** Tells the hooks, once per tick, that title, agents, a state or a waiting flag changed. */
  private noticeChange(): void {
    const info = this.info();
    const shape = JSON.stringify([info.title, info.agents, info.archived, info.changed]);
    if (shape === this.shape) return;
    this.shape = shape;
    if (this.dirty || !this.hooks.changed) return;
    this.dirty = true;
    queueMicrotask(() => {
      this.dirty = false;
      if (!this.closed) this.hooks.changed!(this);
    });
  }

  private record(by: Actor, body: EventBody): Event {
    const event = { seq: this.log.events.length, at: Date.now(), by, ...body } as Event;
    this.log.append(event);
    this.track(event);
    this.noticeChange();
    for (const subscriber of this.subscribers) subscriber({ type: "event", session: this.id, event });
    this.hooks.recorded?.(this, event);
    if (event.type === "turn_ended" || event.type === "agent_state")
      this.hooks.note(`${this.id} ${event.agent} ${event.type === "turn_ended" ? `turn ${event.reason}` : event.state}${event.message ? `: ${hideEmails(event.message)}` : ""}`);
    return event;
  }

  private track(event: Event): void {
    switch (event.type) {
      case "session_created":
        this.cwd = event.cwd;
        this.title = event.title;
        if (event.title) this.titledBy = "person";
        break;
      case "session_titled":
        this.title = event.title;
        this.titledBy = event.by.kind === "user" ? "person" : event.by.kind;
        break;
      case "agent_added":
        this.agents.set(event.agent, {
          id: event.agent,
          backend: event.backend,
          state: "idle",
          chosen: {},
          turn: false,
          tried: new Set(),
          limitHit: false,
          queue: [],
          asks: new Map(),
          partial: new Map(),
        });
        break;
      case "agent_state":
        this.agents.get(event.agent)!.state = event.state;
        break;
      case "agent_model": {
        const agent = this.agents.get(event.agent)!;
        agent.model = event.model;
        agent.resolved = event.resolved;
        agent.modelName = event.name;
        if (event.by.kind !== "agent") agent.chosen.model = event.model;
        break;
      }
      case "agent_effort": {
        const agent = this.agents.get(event.agent)!;
        agent.effort = event.effort ?? undefined;
        agent.chosen.effort = event.effort;
        break;
      }
      case "agent_profile": {
        const agent = this.agents.get(event.agent)!;
        agent.profile = event.profile;
        agent.chosen.profile = event.profile;
        break;
      }
      case "agent_mode": {
        // Once someone chose a mode, the backend's own switches (leaving plan mode) are kept too.
        const agent = this.agents.get(event.agent)!;
        agent.mode = event.mode;
        if (event.by.kind !== "agent" || agent.chosen.mode !== undefined) agent.chosen.mode = event.mode;
        break;
      }
      case "prompt": {
        const agent = this.agents.get(event.agent)!;
        agent.turn = true;
        if (event.queued) agent.queue = agent.queue.filter((p) => p.queued !== event.queued);
        break;
      }
      case "prompt_queued":
        this.agents.get(event.agent)!.queue.push({ queued: event.queued, text: event.text, by: event.by, ...(event.images ? { images: event.images } : {}) });
        break;
      case "prompt_unqueued": {
        const agent = this.agents.get(event.agent)!;
        agent.queue = agent.queue.filter((p) => p.queued !== event.queued);
        break;
      }
      case "session_archived":
        this.archived = event.archived;
        break;
      case "tool_result":
        if (event.change) {
          this.changedFiles.add(event.change.path);
          this.added += event.change.added;
          this.removed += event.change.removed;
        }
        break;
      case "turn_ended":
        this.agents.get(event.agent)!.turn = false;
        break;
      case "message":
      case "thinking":
        this.agents.get(event.agent)!.partial.delete(event.id);
        break;
      case "asked":
        this.agents.get(event.agent)!.asks.set(event.ask, event.choices);
        break;
      case "answered":
        this.agents.get(event.agent)!.asks.delete(event.ask);
        break;
    }
  }
}

/** The first non-empty line, trimmed, at most 80 characters. */
export function titleFrom(text: string): string {
  const line = text.split("\n").map((l) => l.trim()).find((l) => l) ?? "";
  return [...line].slice(0, 80).join("");
}

function isRunning(state: AgentState): boolean {
  return state === "starting" || state === "ready" || state === "working";
}

export function logPath(data: string, id: SessionId): string {
  return join(data, "sessions", `${id}.jsonl`);
}

/** Removes what the core stores for a session: its log, the sidecar and stored images. Nothing of the backend's own. */
export function removeSessionFiles(data: string, id: SessionId): void {
  for (const path of [logPath(data, id), sidecarPath(data, id), join(data, "blobs", id)]) rmSync(path, { recursive: true, force: true });
}

function sidecarPath(data: string, id: SessionId): string {
  return join(data, "sessions", `${id}.json`);
}
