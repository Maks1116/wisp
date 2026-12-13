import type { CoreInfo } from "../../src/protocol.ts";
import { fakeBackend, press, send, sessionState } from "./tui-pickers.ts";

export const INFO: CoreInfo = {
  core: "0.1.0+abc123",
  data: "/home/ada/.local/share/wisp",
  socket: "/run/user/1000/wisp.sock",
  config: "/home/ada/.config/wisp/config.toml",
  allowBypass: false,
  keepApiKey: false,
  defaults: { model: "sonnet", effort: "high", switchOnLimit: true, switchOrder: ["default", "work"] },
  profiles: [
    {
      id: "default",
      available: true,
      account: { email: "ann@example.com", organization: "Ann's Organization", plan: "max" },
    },
    {
      id: "work",
      dir: "~/.claude-work",
      available: true,
      account: { email: "ann@corp.example", organization: "Corp Example", plan: "team" },
    },
    {
      id: "spare",
      dir: "~/.claude-spare",
      available: false,
      reason: "not signed in: run CLAUDE_CONFIG_DIR=~/.claude-spare claude",
    },
  ],
};

export async function opened(width = 110, height = 44) {
  const state = sessionState(width, height);
  const { backend, calls } = fakeBackend(state);
  const effects = await send(state, backend, press(",", { alt: true }));
  return { state, backend, calls, effects };
}
