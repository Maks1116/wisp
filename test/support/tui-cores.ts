import { afterEach, expect } from "bun:test";
import { join } from "node:path";
import { channel } from "../../src/client/channel.ts";
import { pairCommand } from "../../src/client/cli.ts";
import { connect } from "../../src/client/connection.ts";
import { knownCores } from "../../src/client/cores.ts";
import { deviceKey } from "../../src/client/identity.ts";
import { remoteLayer } from "../../src/core/remote.ts";
import { handle } from "../../src/tui/input.ts";
import { key } from "../../src/tui/keys.ts";
import { startLinks, type Extra, type OtherCore } from "../../src/tui/links.ts";
import { cardOf, remember } from "../../src/tui/main.ts";
import { initialState, type State } from "../../src/tui/state.ts";
import { testSettings } from "./tui.ts";
import { startFake, tempDir, type FakeCore, type Watched } from "./harness.ts";

/**
 * Real cores on loopback for a terminal client that shows several: a local one on its socket and
 * paired ones, each with a titled session. Registers its own cleanup.
 */
export function useCores() {
let dir: ReturnType<typeof tempDir>;
  const fakes: FakeCore[] = [];
  const stops: (() => void)[] = [];
  
  afterEach(async () => {
    for (const stop of stops.splice(0)) stop();
    for (const f of fakes.splice(0)) await f.core.stop().catch(() => {});
    dir?.[Symbol.dispose]();
  });
  
  async function until(check: () => boolean, ms = 6000) {
    const end = Date.now() + ms;
    while (!check()) {
      if (Date.now() > end) throw new Error("timed out");
      await Bun.sleep(5);
    }
  }
  
  const k = (state: State, name: string, mods: Record<string, boolean> = {}) => handle(state, { type: "key", key: key(name, mods) });
  
  const listening = () => ({ remote: { listen: "127.0.0.1:0" }, remoteLayer: remoteLayer({ handshakeMs: 2000 }) });
  
  /** A core on loopback, paired with the client folder under `name`, with one titled session. */
  async function pairedCore(name: string, folder: string, title: string, approver = false) {
    const fake = await startFake(join(dir.path, name), listening());
    fakes.push(fake);
    const owner = await fake.client();
    const { ticket } = (await owner.request({ type: "create_ticket", approver } as never)) as unknown as { ticket: string };
    const quiet = { out: () => {}, err: () => {}, folder, ask: async () => "y" };
    expect(await pairCommand([ticket, "--name", "laptop", "--as", name], quiet)).toBe(0);
    await titled(owner, join(dir.path, name), title);
    return { fake, owner };
  }
  
  async function titled(owner: Watched, cwd: string, title: string) {
    const { session } = await owner.request({ type: "create_session", cwd });
    await owner.request({ type: "set_title", session: session.id, title });
    return session.id;
  }
  
  /** The local core and every paired one, each on its own link, as `wisp ui` starts them. */
  async function setup(names: string[], extra: OtherCore[] = [], approverOn: string[] = [], more: Extra = {}) {
    dir = tempDir();
    const folder = join(dir.path, "client");
    const local = await startFake(join(dir.path, "local"), listening());
    fakes.push(local);
    const localOwner = await local.client();
    await titled(localOwner, join(dir.path, "local"), "here work");
    const cores: Record<string, { fake: FakeCore; owner: Watched }> = {};
    for (const name of names) cores[name] = await pairedCore(name, folder, `${name} work`, approverOn.includes(name));
    const keys = deviceKey(folder);
    const others = [
      ...knownCores(folder).map((core) => {
        const dial = channel(core, keys, "test ui");
        return { name: core.name, connect: () => connect(dial, "test ui"), card: cardOf(core) };
      }),
      ...extra,
    ];
    const state = initialState(testSettings(), { width: 90, height: 24 }, join(dir.path, "local"), dir.path);
    const links = startLinks(state, { connect: () => connect(local.socket, "test ui"), changed: () => {} }, others, { remember: remember(folder), stored: () => knownCores(folder), ...more });
    stops.push(() => links.stop());
    return { state, links, cores, local, localOwner, folder };
  }
  
  const connected = (state: State, key: string) => state.cores.get(key)?.connection.state === "connected" && state.cores.get(key)!.sessions.length > 0;
  return { setup, pairedCore, titled, until, k, connected, listening, path: () => dir.path };
}
