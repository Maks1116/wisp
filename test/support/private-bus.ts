import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A session bus of the test's own, in a temp folder: never the owner's. Undefined when
 * dbus-daemon is not installed. `stop` ends that daemon by its pid and removes the folder.
 */
export async function privateBus(): Promise<{ address: string; stop(): void } | undefined> {
  const daemon = Bun.which("dbus-daemon");
  if (!daemon) return undefined;
  const dir = mkdtempSync(join(tmpdir(), "wisp-bus-"));
  const conf = join(dir, "bus.xml");
  writeFileSync(
    conf,
    `<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN" "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig><type>session</type><listen>unix:dir=${dir}</listen><auth>EXTERNAL</auth>
<policy context="default"><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/><allow own="*"/></policy></busconfig>`,
  );
  const p = Bun.spawn([daemon, `--config-file=${conf}`, "--print-address", "--nofork"], { stdout: "pipe", stderr: "ignore" });
  const reader = p.stdout.getReader();
  let text = "";
  while (!text.includes("\n")) {
    const { value, done } = await reader.read();
    if (done) break;
    text += new TextDecoder().decode(value);
  }
  reader.releaseLock();
  return {
    address: text.trim(),
    stop() {
      p.kill();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
