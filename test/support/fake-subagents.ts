import type { DriverOutput } from "../../src/core/driver.ts";
import type { SubagentUsage } from "../../src/protocol.ts";

/** What a subagent script needs of the fake driver. */
export type ScriptIo = {
  emit(out: DriverOutput): void;
  tick(): Promise<void>;
  end(reason: "completed" | "cancelled"): void;
  onAnswer(f: ((choice: string) => void) | undefined): void;
  onCancel(f: (() => void) | undefined): void;
};

export const SUBAGENT_USAGE: SubagentUsage = { tokens: 1200, toolUses: 1, durationMs: 40 };
const CHOICES = [
  { id: "allow", label: "Allow", kind: "allow" },
  { id: "reject", label: "Reject", kind: "reject" },
] as const;

/**
 * Subagents as the Claude driver reports them, scripted by the prompt's first word:
 * `agents N K` runs N subagents at once (3 by default), each saying K messages (2 by default), with
 * a Read inside each. `agents-nested` runs a subagent that starts one of its own. `agents-ask` has
 * a subagent ask to write a file and obey the answer. `agents-fail` has one fail. `agents-hang`
 * has one work until the turn is cancelled, then end as stopped. `agents-background` starts one
 * that reports after the turn ended, then a turn of the agent's own. False for any other word.
 */
export async function subagentScript(word: string, args: string[], n: number, io: ScriptIo): Promise<boolean> {
  const { emit, tick } = io;
  const start = (
    i: number | string,
    description: string,
    extra: { parent?: string; background?: boolean; by?: string } = {},
  ) => {
    const call = `a${n}.${i}`;
    const subagent = `sa${n}.${i}`;
    emit({
      type: "tool_call",
      call,
      name: "Agent",
      title: `Agent: ${description}`,
      input: { description, prompt: `Do ${description}` },
      ...(extra.by ? { subagent: extra.by } : {}),
    });
    emit({
      type: "subagent_started",
      subagent,
      call,
      description,
      kind: "general-purpose",
      ...(extra.parent ? { parent: extra.parent } : {}),
      ...(extra.background ? { background: true } : {}),
    });
    return { call, subagent, from: { parent: call, subagent } };
  };
  const finish = (s: { call: string; subagent: string }, ok: boolean, text: string, by?: string) => {
    emit({
      type: "subagent_ended",
      subagent: s.subagent,
      outcome: ok ? "completed" : "failed",
      summary: text,
      model: "fake-1",
      usage: SUBAGENT_USAGE,
    });
    emit({ type: "tool_result", call: s.call, ok, text, ...(by ? { subagent: by } : {}) });
  };
  switch (word) {
    case "agents": {
      const count = Number(args[0] ?? 3);
      const talk = Number(args[1] ?? 2);
      const all = Array.from({ length: count }, (_, i) => start(i, `part ${i}`));
      for (let k = 0; k < talk; k++) {
        for (const [i, s] of all.entries()) {
          emit({ type: "delta", id: `${s.subagent}.m${k}`, kind: "message", text: `part ${i} `, ...s.from });
          emit({ type: "message", id: `${s.subagent}.m${k}`, text: `part ${i} says ${k}`, ...s.from });
        }
        await tick();
      }
      for (const [i, s] of all.entries()) {
        emit({
          type: "tool_call",
          call: `${s.subagent}.r`,
          name: "Read",
          title: `Read part${i}.txt`,
          input: { file_path: `part${i}.txt` },
          ...s.from,
        });
        emit({
          type: "tool_result",
          call: `${s.subagent}.r`,
          ok: true,
          text: `contents of part ${i}`,
          subagent: s.subagent,
        });
      }
      await tick();
      for (const [i, s] of all.entries()) finish(s, true, `part ${i} done`);
      emit({ type: "message", id: `m${n}`, text: `All ${count} parts done.` });
      io.end("completed");
      return true;
    }
    case "agents-nested": {
      const outer = start("outer", "survey");
      emit({ type: "message", id: `${outer.subagent}.m`, text: "I will ask a helper.", ...outer.from });
      const inner = start("inner", "look closer", { parent: outer.subagent, by: outer.subagent });
      emit({ type: "message", id: `${inner.subagent}.m`, text: "Found the detail.", ...inner.from });
      await tick();
      finish(inner, true, "the detail", outer.subagent);
      finish(outer, true, "surveyed");
      io.end("completed");
      return true;
    }
    case "agents-ask": {
      const s = start("w", "write a file");
      const call = `${s.subagent}.w`;
      emit({
        type: "tool_call",
        call,
        name: "Write",
        title: "Write sub.txt",
        input: { file_path: "sub.txt" },
        ...s.from,
      });
      io.onAnswer((choice) => {
        io.onAnswer(undefined);
        const ok = choice !== "reject";
        emit({ type: "tool_result", call, ok, text: ok ? "wrote sub.txt" : "rejected", subagent: s.subagent });
        finish(s, true, ok ? "written" : "not written");
        io.end("completed");
      });
      emit({ type: "asked", ask: `q${n}`, call, title: "Write sub.txt", choices: [...CHOICES], subagent: s.subagent });
      return true;
    }
    case "agents-fail": {
      const s = start("f", "break");
      emit({ type: "message", id: `${s.subagent}.m`, text: "This will not work.", ...s.from });
      finish(s, false, "it failed");
      emit({ type: "message", id: `m${n}`, text: "The helper failed." });
      io.end("completed");
      return true;
    }
    case "agents-hang": {
      const s = start("h", "work forever");
      emit({ type: "delta", id: `${s.subagent}.m`, kind: "message", text: "working", ...s.from });
      // As the Claude driver does when the turn ends cancelled with a subagent still in the foreground.
      io.onCancel(() => {
        emit({ type: "subagent_ended", subagent: s.subagent, outcome: "stopped", message: "the turn was cancelled" });
        io.end("cancelled");
      });
      return true;
    }
    case "agents-background": {
      const s = start("b", "count", { background: true });
      emit({ type: "tool_result", call: s.call, ok: true, text: "Async agent launched successfully." });
      io.end("completed");
      await tick();
      emit({ type: "message", id: `${s.subagent}.m`, text: "3", ...s.from });
      await tick();
      emit({
        type: "subagent_ended",
        subagent: s.subagent,
        outcome: "completed",
        summary: "counted 3",
        model: "fake-1",
        usage: SUBAGENT_USAGE,
      });
      emit({ type: "woke", text: "Background task completed: count" });
      emit({ type: "agent_state", state: "working" });
      emit({ type: "message", id: `w${n}`, text: "It counted 3." });
      io.end("completed");
      return true;
    }
  }
  return false;
}
