import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Loaded before every test file (bunfig.toml). A wisp process a test starts inherits this
// environment, so it must never find the owner's own config or data: a core that read the real
// `[remote]` table would listen on the owner's port and dial the owner's relay under a test key.
const home = mkdtempSync(join(tmpdir(), "wisp-test-home-"));
process.env.XDG_CONFIG_HOME = join(home, "config");
process.env.XDG_DATA_HOME = join(home, "data");
// Nor the owner's desktop: a core a test starts must not put a tray on the live session bus.
delete process.env.DBUS_SESSION_BUS_ADDRESS;
process.on("exit", () => rmSync(home, { recursive: true, force: true }));
