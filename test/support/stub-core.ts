import type { Dial } from "../../src/client/lines.ts";

const WELCOME = { type: "welcome", protocol: 1, core: "stub", user: "ann", modes: {}, profiles: [], local: false, home: "/home/ann", cwd: "/home/ann" };

/**
 * A core played by the test over a `Dial`: it welcomes, answers requests from `answers`, and sends
 * whatever lines `say` is given, such as message types this client has never seen. `cut` ends the
 * stream as a transport would, with its reason.
 */
export function stubCore(answers: Record<string, unknown>) {
  let deliver: ((line: string) => void) | undefined;
  let cut: ((reason?: string) => void) | undefined;
  let dials = 0;
  const dial: Dial = async (on) => {
    dials++;
    deliver = on.line;
    cut = on.closed;
    queueMicrotask(() => on.line(JSON.stringify(WELCOME)));
    return {
      send(line) {
        const m = JSON.parse(line) as { id?: number; type: string };
        if (m.type === "hello" || m.id === undefined) return;
        const result = answers[m.type];
        queueMicrotask(() => on.line(JSON.stringify(result === undefined ? { type: "error", id: m.id, code: "unsupported", message: "no" } : { type: "reply", id: m.id, result })));
      },
      close: () => on.closed(),
      greeted: true,
    };
  };
  return { dial, say: (line: string) => deliver?.(line), cut: (reason?: string) => cut?.(reason), dials: () => dials };
}
