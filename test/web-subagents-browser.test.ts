import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { remoteLayer } from "../src/core/remote.ts";
import { serveWeb } from "../src/web/serve.ts";
import { startFake, tempDir } from "./support/harness.ts";
import { browserFor, builtWeb, launch } from "./support/web-browser.ts";

setDefaultTimeout(90_000);

const BROWSER = browserFor("web-subagents-browser.test.ts");
let dir: ReturnType<typeof tempDir>;
const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
  dir?.[Symbol.dispose]();
});

test.skipIf(!BROWSER)(
  "on the phone each subagent is a collapsed card that opens to its own transcript, and a subagent's question is answered from the top",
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
    const origin = `http://127.0.0.1:${server.port}`;
    const page = await launch(BROWSER!);
    stops.push(() => page.close());
    await page.goto(`${origin}/?pair#${ticket}`);
    await page.until(`document.querySelector("#pair-ticket")?.value.startsWith("wisp1:")`);
    await page.click('[data-pair="ticket"]');
    await page.until(`document.querySelector("#new-cwd")`);
    await page.fill("#new-cwd", dir.path);
    await page.click('form.new button[type="submit"]');
    await page.until(`!document.querySelector("#session").hidden`);

    await page.fill("#prompt", "agents 2 1");
    await page.click("[data-send]");
    await page.until(`document.querySelectorAll("#turns details.subagent.ok").length === 2`);
    expect(await page.evaluate<number>(`document.querySelectorAll("#turns details.subagent[open]").length`)).toBe(0);
    await page.click("#turns details.subagent > summary");
    await page.until(`document.querySelector("#turns details.subagent[open] .message")`);

    await page.click('.chips [data-sheet="subagents"]');
    await page.until(`document.querySelectorAll(".sheet [data-pick]").length === 2`);
    expect(await page.evaluate<string>(`document.querySelector(".sheet").innerText.replace(/\\s+/g, " ")`)).toContain(
      "part 1 general-purpose done",
    );
    await page.click('.sheet [data-pick="sa1.1"]');
    await page.until(
      `!document.querySelector(".sheet") && document.querySelector('details[data-fold="sub-sa1.1"]').open`,
    );

    await page.fill("#prompt", "agents-nested");
    await page.click("[data-send]");
    await page.until(
      `document.querySelectorAll("#turns .turn").length === 2 && !document.querySelector("#turns .end.working")`,
    );
    await page.click('.chips [data-sheet="subagents"]');
    await page.until(`document.querySelectorAll(".sheet [data-pick]").length === 2`);
    const nested = await page.evaluate<string>(`document.querySelectorAll(".sheet [data-pick]")[1].dataset.pick`);
    await page.click(`.sheet [data-pick="${nested}"]`);
    await page.until(`document.querySelector('details[data-fold="sub-${nested}"]')?.open`);

    await page.fill("#prompt", "agents-ask");
    await page.click("[data-send]");
    await page.until(
      `[...document.querySelectorAll(".question p")].some((p) => p.textContent.startsWith("asked by the subagent"))`,
    );
    await page.click(".question:not(.settled) .choice.allow");
    await page.until(
      `document.querySelectorAll("#turns .turn").length === 3 && !document.querySelector("#turns .end.working")`,
    );
    expect(page.logs.filter((l) => /Content.Security.Policy|exception|^error/i.test(l))).toEqual([]);
  },
);
