import type { JoinTarget } from "../worker/join.ts";
import { ticketProblem } from "./join-view.ts";
import type { FirstRunChoice } from "./first-run-screen.ts";

type Opts = { local: boolean; cwd: string; pair(ticket: string, cwd: string): Promise<JoinTarget | { problem: string }> };
type IO = { out(text: string): void; line(): Promise<string | undefined> };

/**
 * The first-run choices as numbered lines, for a console that cannot draw the screen: the same
 * ways in, read a line at a time. A failed pairing asks for the invite again.
 */
export async function plainFirstRun(opts: Opts, io: IO = stdio()): Promise<FirstRunChoice> {
  io.out("wisp lets you work with Claude, a coding agent, from this terminal.\n");
  io.out("Claude runs on a computer you choose: this one, or a friend's who invites you.\n\n");
  const ways = opts.local ? ["Join with an invite", "Use Claude on this machine", "Quit"] : ["Join with an invite", "Quit"];
  ways.forEach((w, i) => io.out(`  ${i + 1}  ${w}\n`));
  for (;;) {
    io.out("Type a number and press enter: ");
    const said = (await io.line())?.trim();
    const way = said === undefined ? "Quit" : ways[Number(said) - 1];
    if (way === "Quit") return { kind: "quit" };
    if (way === "Use Claude on this machine") return { kind: "local" };
    if (way === "Join with an invite") break;
  }
  for (;;) {
    io.out("Paste the invite and press enter: ");
    const ticket = (await io.line())?.replace(/\s+/g, "");
    if (ticket === undefined) return { kind: "quit" };
    const problem = ticketProblem(ticket);
    const got = problem ? { problem } : await opts.pair(ticket, opts.cwd);
    if ("problem" in got) {
      io.out(`${got.problem}\n`);
      continue;
    }
    io.out(`Joined ${got.core.name}. Lend it this folder too, so Claude can work on it? ${opts.cwd}\ny - lend it   n - just connect: `);
    const answer = (await io.line())?.trim().toLowerCase();
    return { kind: "joined", target: got, lend: answer === "y" };
  }
}

/** Lines from standard input, one per call, undefined once it ends. */
function stdio(): IO {
  const lines: string[] = [];
  const waiting: ((l: string | undefined) => void)[] = [];
  let rest = "";
  let ended = false;
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk: string) => {
    rest += chunk;
    for (let at = rest.indexOf("\n"); at !== -1; at = rest.indexOf("\n")) {
      const line = rest.slice(0, at).replace(/\r$/, "");
      rest = rest.slice(at + 1);
      const w = waiting.shift();
      w ? w(line) : lines.push(line);
    }
  });
  process.stdin.on("end", () => ((ended = true), waiting.splice(0).forEach((w) => w(undefined))));
  process.stdin.resume();
  return {
    out: (text) => void process.stdout.write(text),
    line: () => (lines.length ? Promise.resolve(lines.shift()) : ended ? Promise.resolve(undefined) : new Promise((r) => waiting.push(r))),
  };
}

/** A console opened by a double-click closes when wisp ends: an error waits for enter first, so it can be read. */
export async function holdOpen(message: string) {
  const io = stdio();
  io.out(`${message}\n\nenter - close\n`);
  await io.line();
}
