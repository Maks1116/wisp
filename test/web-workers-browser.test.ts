import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { remoteLayer } from "../src/core/remote.ts";
import { buildWeb } from "../src/web/build.ts";
import { serveWeb } from "../src/web/serve.ts";
import { startFake, tempDir } from "./support/harness.ts";
import { device } from "./support/remote.ts";
import { browserFor, launch } from "./support/web-browser.ts";

setDefaultTimeout(90_000);

const BROWSER = browserFor("web-workers-browser.test.ts");
let dir: ReturnType<typeof tempDir>;
const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
  dir?.[Symbol.dispose]();
});

test.skipIf(!BROWSER)("the new-session form offers each connected worker, its folder following, and the session's chip says where it runs and when the worker is away", async () => {
  dir = tempDir();
  const out = join(dir.path, "web");
  await buildWeb(out);
  const fake = await startFake(join(dir.path, "core"), { remote: { listen: "127.0.0.1:0" }, remoteLayer: remoteLayer({ handshakeMs: 4000 }) });
  stops.push(() => fake.core.stop());
  const owner = await fake.client();
  const worker = (await owner.request({ type: "create_ticket", worker: true })) as unknown as { ticket: string };
  const box = await device({ ticket: worker.ticket, name: "box" });
  stops.push(() => box.close());
  await box.next((m) => m.type === "welcome");
  await box.request({ type: "offer_worker", name: "box", os: "linux", root: "/srv/work" });
  const { ticket } = (await owner.request({ type: "create_ticket", approver: true })) as unknown as { ticket: string };
  const server = serveWeb(out, 0);
  stops.push(() => server.stop(true));
  const page = await launch(BROWSER!);
  stops.push(() => page.close());
  await page.goto(`http://127.0.0.1:${server.port}/?pair#${ticket}`);
  await page.until(`document.querySelector("#pair-ticket")?.value.startsWith("wisp1:")`);
  await page.click('[data-pair="ticket"]');
  await page.until(`document.querySelectorAll("#new-where option").length === 2`);
  expect(await page.evaluate<string>(`[...document.querySelectorAll("#new-where option")].map((o) => o.textContent).join("|")`)).toBe("this machine|box  Linux  /srv/work");
  await page.evaluate(`(() => { const s = document.querySelector("#new-where"); s.value = "box"; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  expect(await page.evaluate<string>(`document.querySelector("#new-cwd").value`)).toBe("/srv/work");
  await page.fill("#new-cwd", "/etc");
  await page.click('form.new button[type="submit"]');
  await page.until(`document.body.innerText.includes("must be inside box's folder /srv/work")`);
  await page.fill("#new-cwd", "/srv/work/app");
  await page.click('form.new button[type="submit"]');
  await page.until(`!document.querySelector("#session").hidden && document.querySelector(".chips [data-worker]")`);
  expect(await page.evaluate<string>(`document.querySelector(".chips [data-worker]").textContent`)).toBe("on box  Linux");
  box.close();
  await page.until(`document.querySelector(".chips [data-worker]")?.textContent === "on box  Linux, away"`);

  const ticket2 = (await owner.request({ type: "create_ticket", worker: true })) as unknown as { ticket: string };
  const pi = await device({ ticket: ticket2.ticket, name: "pi" });
  stops.push(() => pi.close());
  await pi.next((m) => m.type === "welcome");
  await pi.request({ type: "offer_worker", name: "pi", os: "linux", root: "/srv/pi" });
  await page.until(`document.querySelector("button.notice[data-where]")?.textContent.includes("pi joined with /srv/pi")`);
  await page.click("button.notice[data-where]");
  await page.until(`document.querySelector("#new-where")?.value === "pi"`);
  expect(await page.evaluate<string>(`document.querySelector("#new-cwd").value`)).toBe("/srv/pi");
});
