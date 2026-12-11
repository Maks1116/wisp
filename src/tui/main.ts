import { homedir } from "node:os";
import { connect, connectOrStart } from "../client/connection.ts";
import { runApp } from "./app.ts";
import { Grid } from "./grid.ts";
import { ansiLines } from "./paint.ts";
import { configPath, defaultsToml, load } from "./settings.ts";
import { applyUpdate, initialState } from "./state.ts";
import { frame } from "./views/frame.ts";

/** Takes the UI's own flags out of argv. The rest are the shared ones `main.ts` parses. */
export function uiFlags(argv: string[]): { frame?: { width: number; height: number }; ansi: boolean; printDefaults: boolean; rest: string[] } {
  const rest: string[] = [];
  let size: { width: number; height: number } | undefined;
  let ansi = false;
  let printDefaults = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--frame") {
      const m = /^(\d+)x(\d+)$/.exec(argv[++i] ?? "");
      if (!m) throw new Error("--frame takes WIDTHxHEIGHT, as in 110x32");
      size = { width: Number(m[1]), height: Number(m[2]) };
    } else if (arg === "--ansi") ansi = true;
    else if (arg === "--print-defaults") printDefaults = true;
    else rest.push(arg);
  }
  return { frame: size, ansi, printDefaults, rest };
}

export type UiArgs = ReturnType<typeof uiFlags> & { socket: string; data: string; session?: string; coreCommand: string[] };

export async function ui(args: UiArgs): Promise<void> {
  if (args.printDefaults) return void process.stdout.write(defaultsToml());
  if (args.frame) return printFrame(args, args.frame);
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error("wisp ui needs a terminal. Use --frame WxH to print one frame.");
  let first = true;
  await runApp({
    session: args.session,
    configPath: configPath(),
    connect: () => {
      if (!first) return connect(args.socket, "wisp ui");
      first = false;
      return connectOrStart(args.socket, args.data, args.coreCommand, "wisp ui");
    },
  });
}

/** One frame of the current state as text: how scripts and tests look at the real thing. */
async function printFrame(args: UiArgs, size: { width: number; height: number }) {
  const { settings } = load(configPath());
  const state = initialState(settings, size, process.cwd(), homedir());
  const conn = await connect(args.socket, "wisp ui --frame");
  state.me = conn.welcome.user;
  state.modes = conn.welcome.modes ?? {};
  state.connection = { state: "connected" };
  state.sessions = (await conn.request({ type: "list_sessions" })).sessions;
  state.limits = { ...conn.limits };
  state.profileLimits = { ...conn.profileLimits };
  state.profiles = conn.welcome.profiles ?? [];
  state.open = args.session ?? state.sessions.filter((s) => s.cwd === state.cwd).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id;
  if (state.open) {
    const reading = (async () => {
      for await (const u of conn.updates) applyUpdate(state, u.session, u);
    })();
    await conn.request({ type: "attach", session: state.open, from: 0 });
    await Bun.sleep(0);
    conn.close();
    await reading;
  } else conn.close();
  const { grid } = frame(state);
  process.stdout.write((args.ansi ? ansiLines(grid, settings.colors) : plainLines(grid)) + "\n");
}

function plainLines(grid: Grid): string {
  return grid.rows().map((r) => r.replace(/\u{10eeee}[̀-\u{1d244}]*/gu, " ").trimEnd()).join("\n");
}
