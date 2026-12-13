import { connect } from "../client/connection.ts";
import { readTrayConfig } from "./config.ts";
import { type TrayView, trayLink } from "./link.ts";
import { browserCommand, selfCommand, terminalCommand } from "./terminal.ts";

export const TRAY_USAGE = "usage: wisp tray --socket PATH --config FILE";

/** `wisp tray`: a client over the local socket that ends when the core does. The core starts it (start.ts). */
export async function trayCommand(argv: string[]): Promise<number> {
  const at = (flag: string) => argv[argv.indexOf(flag) + 1];
  const [socket, config] = [at("--socket"), at("--config")];
  if (!argv.includes("--socket") || !socket || !config) {
    console.error(TRAY_USAGE);
    return 2;
  }
  const conn = await connect(socket, "wisp tray");
  const said = (line: string) => void process.stderr.write(`${line}\n`);
  const spawn = (cmd: string[] | undefined, what: string) => {
    if (!cmd) return said(`wisp tray: no terminal found for ${what}: set [core] terminal`);
    Bun.spawn(cmd, { stdio: ["ignore", "ignore", "ignore"], detached: true }).unref();
  };
  const run = {
    open: (session?: string) => {
      const ui = [...selfCommand(), "ui", "--socket", socket, ...(session ? ["--session", session] : [])];
      spawn(
        terminalCommand(ui, {
          configured: readTrayConfig(config).terminal,
          env: process.env,
          platform: process.platform,
          which: (n) => Bun.which(n) ?? undefined,
        }),
        "Open wisp",
      );
    },
    url: (url: string) => spawn(browserCommand(url, process.platform), "the browser"),
    said,
  };
  let link: ReturnType<typeof trayLink> | undefined;
  const click = (id: string) => void link?.click(id);
  const view: TrayView =
    process.platform === "win32"
      ? (await import("./windows.ts")).windowsTray(click)
      : await (await import("./linux.ts")).linuxTray(process.env.DBUS_SESSION_BUS_ADDRESS ?? "", click);
  link = trayLink(conn, view, run);
  await conn.closed;
  view.stop();
  return 0;
}
