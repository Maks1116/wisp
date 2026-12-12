import type {
  SDKTaskNotificationMessage,
  SDKTaskProgressMessage,
  SDKTaskStartedMessage,
  SDKTaskUpdatedMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { CallId, SubagentId, SubagentOutcome, SubagentUsage } from "../protocol.ts";
import type { DriverOutput } from "./driver.ts";

const MAX_DESCRIPTION = 200;
const MAX_SUMMARY = 2000;
/** Ended subagents remembered so a late end or message is not taken for a new one. */
const REMEMBERED = 256;

type Open = { id: SubagentId; call?: CallId; background: boolean; model?: string; usage?: SubagentUsage; ok?: boolean };

/**
 * Claude Code's subagents as the session's events. A subagent is a `local_agent` task: its
 * `task_started` gives the Agent call, its parent task and whether it runs in the background, its
 * messages carry `agent_id` (newer Claude Code) or at least `parent_tool_use_id`, and its
 * `task_notification` ends it. Other tasks (shells, monitors, workflows) are not subagents.
 */
export class ClaudeSubagents {
  private readonly open = new Map<SubagentId, Open>();
  private readonly byCall = new Map<CallId, SubagentId>();
  private readonly ended: SubagentId[] = [];
  private readonly calls = new Map<CallId, SubagentId>();

  constructor(private readonly emit: (out: DriverOutput) => void) {}

  /** A task started. True when it is a subagent, now announced. */
  started(m: SDKTaskStartedMessage): boolean {
    const subagent = m.task_type === "local_agent" || (m.task_type === undefined && m.subagent_type !== undefined);
    if (!subagent || m.skip_transcript || this.open.has(m.task_id) || this.ended.includes(m.task_id)) return subagent;
    const call = m.tool_use_id;
    this.open.set(m.task_id, { id: m.task_id, ...(call ? { call } : {}), background: m.is_backgrounded === true });
    if (call) this.byCall.set(call, m.task_id);
    const parent = m.parent_task_id && this.known(m.parent_task_id) ? m.parent_task_id : undefined;
    this.emit({
      type: "subagent_started",
      subagent: m.task_id,
      ...(call ? { call } : {}),
      ...(parent ? { parent } : {}),
      description: cut(m.description, MAX_DESCRIPTION),
      ...(m.subagent_type ? { kind: cut(m.subagent_type, 80) } : {}),
      ...(m.is_backgrounded ? { background: true } : {}),
    });
    return true;
  }

  /** A running subagent's usage so far, kept for its end. */
  progress(m: SDKTaskProgressMessage) {
    const s = this.open.get(m.task_id);
    if (s) s.usage = usageOf(m.usage);
  }

  /** A subagent moved to the background keeps running after its call returns. */
  updated(m: SDKTaskUpdatedMessage) {
    const s = this.open.get(m.task_id);
    if (s && m.patch.is_backgrounded) s.background = true;
  }

  /** A task ended. Its subagent's end is recorded, and what it was is returned, or undefined for another task. */
  notified(m: SDKTaskNotificationMessage): { background: boolean } | undefined {
    const s = this.open.get(m.task_id);
    if (!s) return undefined;
    const outcome: SubagentOutcome = m.status;
    this.finish(s, outcome, { ...(m.summary ? { summary: cut(m.summary, MAX_SUMMARY) } : {}), ...(m.usage ? { usage: usageOf(m.usage) } : {}) });
    return { background: s.background };
  }

  /** The subagent a message from Claude Code belongs to, if any. */
  of(m: { agent_id?: string; parent_tool_use_id?: string | null }): SubagentId | undefined {
    if (m.agent_id && this.known(m.agent_id)) return m.agent_id;
    return m.parent_tool_use_id ? this.byCall.get(m.parent_tool_use_id) : undefined;
  }

  /** Whether `id` is a subagent this agent started, running or ended. */
  known(id: string): boolean {
    return this.open.has(id) || this.ended.includes(id);
  }

  /** A subagent made a tool call: a question about it later names the subagent. */
  calledBy(call: CallId, id: SubagentId) {
    this.calls.set(call, id);
    if (this.calls.size > REMEMBERED) this.calls.delete(this.calls.keys().next().value!);
  }

  /** The subagent that made a tool call, if one did. */
  caller(call: CallId): SubagentId | undefined {
    return this.calls.get(call);
  }

  /** The model a subagent's reply came from. */
  model(id: SubagentId | undefined, model: string) {
    const s = id ? this.open.get(id) : undefined;
    if (s) s.model = model;
  }

  /** A tool call's result: for an Agent call, whether its subagent did what it was asked. */
  result(call: CallId, ok: boolean) {
    const id = this.byCall.get(call);
    const s = id ? this.open.get(id) : undefined;
    if (s) s.ok = ok;
  }

  /**
   * The turn ended. A subagent in the foreground cannot outlive it: one Claude Code said nothing
   * more of is ended here, stopped if the turn was cancelled, else as its call's result says.
   */
  turnEnded(cancelled: boolean) {
    for (const s of [...this.open.values()])
      if (!s.background)
        if (cancelled) this.finish(s, "stopped", { message: "the turn was cancelled" });
        else if (s.ok !== undefined) this.finish(s, s.ok ? "completed" : "failed", {});
        else this.finish(s, "lost", { message: "the turn ended without word of it" });
  }

  /** Claude Code's process ended: nothing that ran in it goes on. */
  processEnded(why: string) {
    for (const s of [...this.open.values()]) this.finish(s, "lost", { message: why });
    this.byCall.clear();
  }

  private finish(s: Open, outcome: SubagentOutcome, extra: { message?: string; summary?: string; usage?: SubagentUsage }) {
    this.open.delete(s.id);
    this.ended.push(s.id);
    if (this.ended.length > REMEMBERED) {
      const gone = this.ended.shift()!;
      for (const [call, id] of this.byCall) if (id === gone) this.byCall.delete(call);
    }
    const usage = extra.usage ?? s.usage;
    this.emit({ type: "subagent_ended", subagent: s.id, outcome, ...extra, ...(usage ? { usage } : {}), ...(s.model ? { model: s.model } : {}) });
  }
}

function usageOf(u: { total_tokens: number; tool_uses: number; duration_ms: number }): SubagentUsage {
  return { tokens: u.total_tokens, toolUses: u.tool_uses, durationMs: u.duration_ms };
}

/** At most `max` code points, printable as the backend wrote them otherwise. */
function cut(text: string, max: number): string {
  const points = [...text];
  return points.length > max ? `${points.slice(0, max - 1).join("")}…` : text;
}
