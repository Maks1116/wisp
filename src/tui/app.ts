import { homedir } from "node:os";
import type { Connection } from "../client/connection.ts";
import type { Grid } from "./grid.ts";
import { handle } from "./input.ts";
import { decode, type Input } from "./keys.ts";
import { imageSender } from "./kitty.ts";
import { paint } from "./paint.ts";
import { load, watchConfig } from "./settings.ts";
import { applySettings, initialState, markOf, notice, openView, running, type State } from "./state.ts";
import { enterTerminal, type Terminal } from "./term.ts";
import { startLink } from "./link.ts";
import { frame } from "./views/frame.ts";

export type AppOptions = { connect(): Promise<Connection>; session?: string; configPath: string };

const size = () => ({ width: process.stdout.columns || 80, height: process.stdout.rows || 24 });

/** The interactive UI: owns the terminal until the person quits. */
export async function runApp(opts: AppOptions): Promise<void> {
  const loaded = load(opts.configPath);
  const state = initialState(loaded.settings, size(), process.cwd(), homedir());
  if (loaded.problems.length) notice(state, `config: ${loaded.problems.join("; ")}`, "warn", 15_000);

  const term = enterTerminal();
  try {
    await run(state, term, opts);
  } catch (error) {
    term.leave();
    throw error;
  }
}

async function run(state: State, term: Terminal, opts: AppOptions) {
  const images = imageSender(!process.env.SSH_CONNECTION && !process.env.SSH_TTY);
  term.onLeave(images.removeAll);
  let graphicsOk = false;
  let prev: Grid | null = null;
  let scheduled = false;

  function render() {
    scheduled = false;
    state.now = Date.now();
    const { grid, images: boxes } = frame(state);
    const out = images.send(boxes) + paint(prev, grid, state.settings.colors);
    prev = grid;
    term.write(out);
  }

  const changed = () => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(render, 8);
  };

  const link = startLink(state, { connect: opts.connect, session: opts.session, changed });

  function quit() {
    link.stop();
    term.leave();
    process.exit(0);
  }

  function apply(input: Input) {
    switch (input.type) {
      case "keyboardFlags":
        return term.pushKeys();
      case "graphics":
        graphicsOk ||= /^i=32\b/.test(input.reply) && /\bU=1\b/.test(input.reply) && input.reply.endsWith(";OK");
        return;
      case "deviceAttributes":
        state.graphics.supported = graphicsOk;
        return changed();
      case "cellSize":
        if (input.width > 0 && input.height > 0) state.graphics.cell = { width: input.width, height: input.height };
        return changed();
    }
    state.now = Date.now();
    for (const effect of handle(state, input)) {
      if (effect.kind === "quit") return quit();
      void link.run(effect);
    }
    changed();
  }

  let rest = "";
  let escTimer: Timer | undefined;
  const decoder = new TextDecoder();
  process.stdin.on("data", (chunk: Buffer) => {
    clearTimeout(escTimer);
    const { inputs, rest: left } = decode(rest + decoder.decode(chunk, { stream: true }));
    rest = left;
    for (const input of inputs) apply(input);
    if (rest)
      escTimer = setTimeout(() => {
        const { inputs } = decode(rest, true);
        rest = "";
        for (const input of inputs) apply(input);
      }, 30);
  });
  process.stdin.resume();

  process.stdout.on("resize", () => {
    state.size = size();
    prev = null;
    changed();
  });

  watchConfig(opts.configPath, () => {
    const next = load(opts.configPath);
    applySettings(state, next.settings);
    notice(state, next.problems.length ? `config: ${next.problems.join("; ")}` : "config reloaded", next.problems.length ? "warn" : "textDim", next.problems.length ? 15_000 : 2000);
    prev = null;
    changed();
  });

  setInterval(() => {
    state.now = Date.now();
    const moving =
      running(openView(state)) ||
      state.sessions.some((s) => markOf(state, s) === "working") ||
      (state.notice && state.notice.until > state.now - 100) ||
      state.connection.state !== "connected";
    if (moving) changed();
  }, 80);

  render();
  await link.done;
}
