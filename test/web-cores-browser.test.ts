import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { remoteLayer } from "../src/core/remote.ts";
import { type FakeCore, startFake, tempDir, type Watched } from "./support/harness.ts";
import { relay } from "./support/relay.ts";
import { browserFor, builtWeb, launch } from "./support/web-browser.ts";

setDefaultTimeout(90_000);

const BROWSER = browserFor("web-cores-browser.test.ts");
let dir: ReturnType<typeof tempDir>;
const stops: (() => unknown)[] = [];

afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
  dir?.[Symbol.dispose]();
});

const ask = (c: Watched, body: unknown) => c.request(body as never) as Promise<any>;

async function core(name: string, relayUrl: string): Promise<{ fake: FakeCore; owner: Watched }> {
  const fake = await startFake(join(dir.path, name), {
    remote: { relay: relayUrl },
    remoteLayer: remoteLayer({ handshakeMs: 4000, relayBackoff: { minMs: 30, maxMs: 200 } }),
  });
  stops.push(() => fake.core.stop());
  const owner = await fake.client();
  while (!(await ask(owner, { type: "core_info" })).remote.relay?.connected) await Bun.sleep(20);
  await ask(owner, { type: "create_session", cwd: join(dir.path, name) }).then(({ session }) =>
    ask(owner, { type: "set_title", session: session.id, title: `${name} work` }),
  );
  return { fake, owner };
}

test.skipIf(!BROWSER)(
  "on the phone, two cores through one relay: the list is grouped by core, each with its state, and an introduction asks first",
  async () => {
    dir = tempDir();
    const { out } = await builtWeb(BROWSER!);
    const r = relay({ files: out });
    stops.push(() => r.stop());
    const desk = await core("desk", r.url);
    const lab = await core("lab", r.url);
    const page = await launch(BROWSER!);
    stops.push(() => page.close());
    for (const [name, c] of [
      ["desk", desk],
      ["lab", lab],
    ] as const) {
      const { ticket } = await ask(c.owner, { type: "create_ticket" });
      await page.goto(`${r.url.replace("ws", "http")}/?pair#${ticket}`);
      await page.until(`document.querySelector("#pair-ticket")?.value.startsWith("wisp1:")`);
      await page.fill("#pair-core", name);
      await page.click('[data-pair="ticket"]');
      await page.until(`document.querySelectorAll(".core-group").length === ${name === "desk" ? 1 : 2}`);
    }
    const groups = `[...document.querySelectorAll(".core-group")].map((g) => g.innerText.replace(/\\s+/g, " ").trim())`;
    await page.until(`${groups}.every((t) => t.includes("work"))`);
    expect(await page.evaluate<string[]>(groups)).toEqual([
      expect.stringMatching(/^lab .*lab work/),
      expect.stringMatching(/^desk .*desk work/),
    ]);

    await page.click('[data-core="desk"]');
    await page.until(
      `!document.querySelector("#session").hidden && document.querySelector(".conn").textContent === "on desk"`,
    );
    await page.click('[data-go="sessions"]');
    await lab.fake.core.stop();
    await page.until(`document.querySelector('[data-core-group="lab"] .core-state')?.textContent.startsWith("lost")`);
    expect(
      await page.evaluate<string | null>(`document.querySelector('[data-core-group="desk"] .core-state')`),
    ).toBeNull();

    const me = (await ask(desk.owner, { type: "list_devices" })).devices[0].id;
    await ask(desk.owner, {
      type: "introduce",
      device: me,
      cores: [
        { name: "far", key: "ef".repeat(32) },
        { name: "lab", key: "cd".repeat(32) },
      ],
    });
    await page.until(`document.querySelector(".offer")`);
    expect(await page.evaluate<string>(`document.querySelector(".offer").innerText.replace(/\\s+/g, " ")`)).toContain(
      "far efef efef efef efef new here lab cdcd cdcd cdcd cdcd conflict: it clashes with a computer kept here, which stays as it is",
    );
    await page.click('[data-offer="no"]');
    await page.until(`!document.querySelector(".offer")`);
    expect(await page.evaluate<number>(`document.querySelectorAll(".core-group").length`)).toBe(2);
  },
);
