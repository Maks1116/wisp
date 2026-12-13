import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { LEND_ELSEWHERE } from "../src/client/reach.ts";
import { remoteLayer } from "../src/core/remote.ts";
import { serveWeb } from "../src/web/serve.ts";
import { startFake, tempDir } from "./support/harness.ts";
import { browserFor, builtWeb, launch } from "./support/web-browser.ts";

setDefaultTimeout(90_000);

const BROWSER = browserFor("web-reach-browser.test.ts");
let dir: ReturnType<typeof tempDir>;
const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
  dir?.[Symbol.dispose]();
});

test.skipIf(!BROWSER)(
  "a page paired by a worker invite says how a folder is lent, and offers no devices or new session on the owner's machine",
  async () => {
    dir = tempDir();
    const { out } = await builtWeb(BROWSER!);
    const fake = await startFake(join(dir.path, "core"), {
      remote: { listen: "127.0.0.1:0" },
      remoteLayer: remoteLayer({ handshakeMs: 4000 }),
    });
    stops.push(() => fake.core.stop());
    const owner = await fake.client();
    await owner.request({ type: "create_session", cwd: dir.path });
    const { ticket } = (await owner.request({ type: "create_ticket", worker: true })) as unknown as { ticket: string };
    const server = serveWeb(out, 0);
    stops.push(() => server.stop(true));
    const page = await launch(BROWSER!);
    stops.push(() => page.close());
    await page.goto(`http://127.0.0.1:${server.port}/?pair#${ticket}`);
    await page.until(`document.querySelector("#pair-ticket")?.value.startsWith("wisp1:")`);
    await page.click('[data-pair="ticket"]');
    await page.until(`document.body.innerText.includes(${JSON.stringify(LEND_ELSEWHERE)})`);
    expect(await page.evaluate<number>(`document.querySelectorAll("form.new, [data-open]").length`)).toBe(0);
    await page.click('[data-go="cores"]');
    await page.until(`document.querySelector("[data-attach]")`);
    expect(await page.evaluate<number>(`document.querySelectorAll("[data-devices]").length`)).toBe(0);
  },
);

test.skipIf(!BROWSER)(
  "a guest's page shows the owner's note above the sessions, hides it on a tap, and shows it again when it changes",
  async () => {
    dir = tempDir();
    const { out } = await builtWeb(BROWSER!);
    const fake = await startFake(join(dir.path, "core"), {
      remote: { listen: "127.0.0.1:0" },
      remoteLayer: remoteLayer({ handshakeMs: 4000 }),
    });
    stops.push(() => fake.core.stop());
    const owner = await fake.client();
    await owner.request({ type: "set_note", text: "Use the app folder.\nAsk first." });
    const { ticket } = (await owner.request({ type: "create_ticket", worker: true })) as unknown as { ticket: string };
    const server = serveWeb(out, 0);
    stops.push(() => server.stop(true));
    const page = await launch(BROWSER!);
    stops.push(() => page.close());
    await page.goto(`http://127.0.0.1:${server.port}/?pair#${ticket}`);
    await page.until(`document.querySelector("#pair-ticket")?.value.startsWith("wisp1:")`);
    await page.click('[data-pair="ticket"]');
    await page.until(`document.querySelector(".note summary")`);
    expect(await page.evaluate<string>(`document.querySelector(".note summary").textContent`)).toEndWith(
      "   Use the app folder.",
    );
    expect(await page.evaluate<string>(`document.querySelector(".note-text").textContent`)).toBe("Ask first.");
    await page.click("[data-note-hide]");
    await page.until(`document.querySelector("[data-note-show]") && !document.querySelector(".note")`);
    await page.click("[data-note-show]");
    await page.until(`document.querySelector(".note")`);
    await page.click("[data-note-hide]");
    await page.until(`!document.querySelector(".note")`);
    await owner.request({ type: "set_note", text: "Back at six." });
    await page.until(`document.querySelector(".note p")?.textContent.endsWith("   Back at six.")`);
    const long = `Read this first: https://example.org/${"x".repeat(200)} ${"and then some more words ".repeat(12)}`;
    await owner.request({ type: "set_note", text: long.trim() });
    await page.until(`document.querySelector(".note p")?.textContent.endsWith("more words")`);
    // A phone's width: the whole note shows, folded onto lines, never past the edge.
    const fit = await page.evaluate<{ right: number; width: number; scroll: number; client: number; lines: number }>(
      `(() => { const p = document.querySelector(".note p"); const r = p.getBoundingClientRect();
        return { right: r.right, width: innerWidth, scroll: p.scrollWidth, client: p.clientWidth,
          lines: Math.round(r.height / parseFloat(getComputedStyle(p).lineHeight || "20")) }; })()`,
    );
    expect(fit.right).toBeLessThanOrEqual(fit.width);
    expect(fit.scroll).toBeLessThanOrEqual(fit.client);
    expect(fit.lines).toBeGreaterThan(3);
  },
);
