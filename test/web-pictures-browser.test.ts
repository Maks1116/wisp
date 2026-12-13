import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { remoteLayer } from "../src/core/remote.ts";
import { serveWeb } from "../src/web/serve.ts";
import { startFake, tempDir } from "./support/harness.ts";
import { browserFor, builtWeb, launch } from "./support/web-browser.ts";

setDefaultTimeout(90_000);

const BROWSER = browserFor("web-pictures-browser.test.ts");
let dir: ReturnType<typeof tempDir>;
const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
  dir?.[Symbol.dispose]();
});

/** A picture made in the page and pasted into the prompt, as a phone's paste or share would give it. */
const pasteDrawn = (w: number, h: number, type: string) => `(async () => {
  const c = document.createElement("canvas"); c.width = ${w}; c.height = ${h};
  const g = c.getContext("2d"); for (let i = 0; i < 400; i++) { g.fillStyle = "hsl(" + (i * 37) % 360 + ",80%,50%)"; g.fillRect(Math.random() * ${w}, Math.random() * ${h}, ${w / 8}, ${h / 8}); }
  const blob = await new Promise((r) => c.toBlob(r, "${type}", 1));
  const dt = new DataTransfer(); dt.items.add(new File([blob], "photo", { type: "${type}" }));
  document.querySelector("#prompt").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
})()`;

test.skipIf(!BROWSER)(
  "a pasted photo is shrunk to a long edge of 1568 and sent, a small picture is kept, and the prompt shows them as thumbnails read from the core",
  async () => {
    dir = tempDir();
    const { out } = await builtWeb(BROWSER!);
    const fake = await startFake(join(dir.path, "core"), {
      remote: { listen: "127.0.0.1:0" },
      remoteLayer: remoteLayer({ handshakeMs: 4000 }),
    });
    stops.push(() => fake.core.stop());
    const owner = await fake.client();
    const { ticket } = (await owner.request({ type: "create_ticket" })) as unknown as { ticket: string };
    const server = serveWeb(out, 0);
    stops.push(() => server.stop(true));
    const page = await launch(BROWSER!);
    stops.push(() => page.close());
    await page.goto(`http://127.0.0.1:${server.port}/?pair#${ticket}`);
    await page.until(`document.querySelector("#pair-ticket")?.value.startsWith("wisp1:")`);
    await page.click('[data-pair="ticket"]');
    await page.until(`document.querySelector("#new-cwd")`);
    await page.fill("#new-cwd", dir.path);
    await page.click('form.new button[type="submit"]');
    await page.until(`!document.querySelector("#session").hidden`);
    await page.evaluate(pasteDrawn(4000, 3000, "image/png"));
    await page.evaluate(pasteDrawn(40, 30, "image/png"));
    await page.until(`document.querySelectorAll("#attached .attached").length === 2`);
    expect(
      await page.evaluate<string[]>(
        `[...document.querySelectorAll("#attached .attached-size")].map((e) => e.textContent.split(" ")[0])`,
      ),
    ).toEqual(["1568x1176", "40x30"]);
    await page.fill("#prompt", "hello");
    await page.click("[data-send]");
    await page.until(`document.querySelectorAll("#turns .prompt-pictures img[src^='blob:']").length === 2`);
    expect(await page.evaluate<number>(`document.querySelectorAll("#attached .attached").length`)).toBe(0);
    await page.click("#turns .picture");
    await page.until(`document.querySelector(".picture-full img")`);
    const prompt = (await owner.request({ type: "list_sessions" })) as unknown as { sessions: { id: string }[] };
    await owner.request({ type: "attach", session: prompt.sessions[0]!.id, from: 0 });
    const seen = await owner.waitFor((u) => u.type === "event" && u.event.type === "prompt");
    expect(
      (seen as unknown as { event: { images: { mime: string; width: number }[] } }).event.images.map((i) => [
        i.mime,
        i.width,
      ]),
    ).toEqual([
      ["image/jpeg", 1568],
      ["image/png", 40],
    ]);
    expect(page.logs.filter((l) => /Content.Security.Policy|exception|^error/i.test(l))).toEqual([]);
  },
);
