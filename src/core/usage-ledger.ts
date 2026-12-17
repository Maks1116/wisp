import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createFile } from "../durable.ts";
import type { Actor, Event } from "../protocol.ts";

/**
 * One finished turn. `device` is absent for a person at the core's machine. `name` is who it was
 * then, for the owner's eyes only. `subagents`: the tokens of the subagents the turn started.
 * Never the prompt, never an email.
 */
export type LedgerEntry = {
  at: number;
  device?: string;
  name: string;
  profile: string;
  model?: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  subagents?: number;
  costUsd?: number;
  durationMs: number;
  session: string;
};

export type Spent = { turns: number; tokens: number; costUsd: number };

export const entryTokens = (e: LedgerEntry) => e.input + e.output + e.cacheRead + e.cacheWrite + (e.subagents ?? 0);

type Reader = (event: Event) => LedgerEntry | undefined;
type TurnState = { by?: Actor; model?: string; subagents: number };

/** Follows one session's events and returns an entry at each turn that ended with usage. */
export function turnReader(session: string): Reader {
  let creator: Actor | undefined;
  const agents = new Map<string, TurnState>();
  const of = (agent: string) => {
    let a = agents.get(agent);
    if (!a) {
      a = { subagents: 0 };
      agents.set(agent, a);
    }
    return a;
  };
  return (event) => {
    if (event.type === "session_created") creator = event.by;
    if (event.type === "prompt") {
      const a = of(event.agent);
      a.by = event.by;
      a.subagents = 0;
    }
    if (event.type === "agent_model") of(event.agent).model = event.resolved ?? event.model;
    if (event.type === "subagent_ended" && event.usage) of(event.agent).subagents += event.usage.tokens;
    if (event.type !== "turn_ended" || !event.usage) return undefined;
    const a = of(event.agent);
    // A turn the agent or the core started belongs to whoever made the session.
    const by = a.by?.kind === "user" ? a.by : creator;
    const u = event.usage;
    const entry: LedgerEntry = {
      at: event.at,
      ...(by?.kind === "user" && by.device ? { device: by.device.id } : {}),
      name: by?.kind === "user" ? (by.device?.name ?? by.name) : "",
      profile: event.profile ?? "default",
      ...(a.model ? { model: a.model } : {}),
      input: u.input,
      output: u.output,
      cacheRead: u.cacheRead,
      cacheWrite: u.cacheWrite,
      ...(a.subagents ? { subagents: a.subagents } : {}),
      ...(u.costUsd !== undefined ? { costUsd: u.costUsd } : {}),
      durationMs: u.durationMs,
      session,
    };
    a.subagents = 0;
    return entry;
  };
}

type SessionLike = { id: string; events: readonly Event[] };

const keyOf = (device: string | undefined, profile: string) => `${device ?? ""}\n${profile}`;

/**
 * `<data>/usage.jsonl`, one line per finished turn, oldest first. Kept whole in memory and indexed
 * by person and profile, so "how much did this device spend on this account since then" reads only
 * that pair's latest entries. A missing file is filled once from the session logs.
 */
export class UsageLedger {
  readonly entries: LedgerEntry[] = [];
  private readonly index = new Map<string, LedgerEntry[]>();
  private readonly readers = new Map<string, Reader>();
  readonly path: string;

  constructor(
    data: string,
    sessions: () => Iterable<SessionLike>,
    private readonly note: (line: string) => void = () => {},
  ) {
    this.path = join(data, "usage.jsonl");
    if (existsSync(this.path)) this.load();
    else this.fill(sessions());
  }

  private load() {
    let text = "";
    try {
      text = readFileSync(this.path, "utf8");
    } catch (error) {
      this.note(`the usage ledger cannot be read: ${(error as Error).message}`);
    }
    for (const line of text.split("\n")) {
      if (!line) continue;
      try {
        const e = JSON.parse(line) as LedgerEntry;
        if (typeof e.at === "number" && typeof e.profile === "string") this.add(e);
      } catch {
        // A torn last line from a crash: the turns before it still count.
      }
    }
  }

  private fill(sessions: Iterable<SessionLike>) {
    const found: LedgerEntry[] = [];
    for (const s of sessions) {
      const read = turnReader(s.id);
      for (const event of s.events) {
        const entry = read(event);
        if (entry) found.push(entry);
      }
    }
    found.sort((a, b) => a.at - b.at);
    for (const e of found) this.add(e);
    try {
      createFile(this.path, found.map((e) => `${JSON.stringify(e)}\n`).join(""));
    } catch (error) {
      this.note(`the usage ledger cannot be written: ${(error as Error).message}`);
    }
  }

  private add(e: LedgerEntry) {
    this.entries.push(e);
    const key = keyOf(e.device, e.profile);
    const list = this.index.get(key);
    if (list) list.push(e);
    else this.index.set(key, [e]);
  }

  /** Called with every event a session records, after the log took it. */
  recorded(session: SessionLike, event: Event) {
    let read = this.readers.get(session.id);
    if (!read) {
      // A session opened from its log: what came before this event sets who and which model.
      read = turnReader(session.id);
      const before = session.events.at(-1) === event ? session.events.slice(0, -1) : session.events;
      for (const e of before) read(e);
      this.readers.set(session.id, read);
    }
    const entry = read(event);
    if (!entry) return;
    this.add(entry);
    try {
      appendFileSync(this.path, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    } catch (error) {
      this.note(`a turn was not written to the usage ledger: ${(error as Error).message}`);
    }
  }

  /** What one person (`undefined`: the core's machine) spent on `profile` from `since` on. */
  spent(device: string | undefined, profile: string, since: number): Spent {
    const out: Spent = { turns: 0, tokens: 0, costUsd: 0 };
    const list = this.index.get(keyOf(device, profile)) ?? [];
    for (let i = list.length - 1; i >= 0 && list[i]!.at >= since; i--) {
      out.turns++;
      out.tokens += entryTokens(list[i]!);
      out.costUsd += list[i]!.costUsd ?? 0;
    }
    return out;
  }

  /** The same pair's entries from `since` on, oldest first. */
  since(device: string | undefined, profile: string, since: number): LedgerEntry[] {
    const list = this.index.get(keyOf(device, profile)) ?? [];
    let i = list.length;
    while (i > 0 && list[i - 1]!.at >= since) i--;
    return list.slice(i);
  }
}
