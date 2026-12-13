import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import type { DriverContext } from "../src/core/driver.ts";
import { remoteLayer } from "../src/core/remote.ts";
import { serveWeb } from "../src/web/serve.ts";
import { fakeFactory, USAGE } from "./support/fake.ts";
import { type FakeCore, startFake, tempDir } from "./support/harness.ts";
import { browserFor, builtWeb, launch } from "./support/web-browser.ts";

setDefaultTimeout(90_000);

const BROWSER = browserFor("web-inert.test.ts");
const MARKUP = `<img src=x onerror="window.pwned='img'"><script>window.pwned='script'</script><a href="javascript:window.pwned='a'">a</a>`;
const MARKDOWN = `${MARKUP}\n\n[click me](javascript:window.pwned='md') and ![pic](javascript:window.pwned='mdimg')`;
let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;
const stops: (() => unknown)[] = [];

afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
  await fake?.core.stop();
  fake = undefined;
  dir?.[Symbol.dispose]();
});

/** The fake agent, except that `markup` answers, runs a tool and names the session in markup. */
function markupAgent() {
  const factory = fakeFactory();
  return (backend: string, ctx: DriverContext) => {
    const driver = factory(backend, ctx);
    const prompt = driver.prompt.bind(driver);
    driver.prompt = (text, images) => {
      if (!text.startsWith("markup")) return prompt(text, images);
      ctx.emit({ type: "agent_state", state: "working" });
      ctx.emit({ type: "message", id: "mk", text: MARKDOWN });
      ctx.emit({ type: "tool_call", call: "t1", name: "Bash", title: MARKUP, input: { command: MARKUP } });
      ctx.emit({ type: "tool_result", call: "t1", ok: true, text: MARKUP });
      ctx.emit({ type: "title", title: MARKUP });
      ctx.emit({ type: "turn_ended", reason: "completed", usage: USAGE });
      ctx.emit({ type: "agent_state", state: "ready" });
    };
    return driver;
  };
}

const ELEMENTS = `[...document.body.querySelectorAll("img, script, a, iframe, object, embed")].filter((e) => !e.matches("button.brand > img.mark[src='mark.svg']")).map((e) => e.outerHTML)`;

test.skipIf(!BROWSER)(
  "markup in an answer, a tool's output, a session title, a device name and a core name stays text",
  async () => {
    dir = tempDir();
    const { out } = await builtWeb(BROWSER!);
    fake = await startFake(join(dir.path, "core"), {
      makeDriver: markupAgent(),
      remote: { listen: "127.0.0.1:0" },
      remoteLayer: remoteLayer({ handshakeMs: 4000 }),
    });
    const owner = await fake.client();
    const { ticket } = (await owner.request({ type: "create_ticket" })) as unknown as { ticket: string };
    const server = serveWeb(out, 0);
    stops.push(() => server.stop(true));
    const origin = `http://127.0.0.1:${server.port}`;
    const page = await launch(BROWSER!);
    stops.push(() => page.close());
    await page.goto(`${origin}/#${ticket}`);
    await page.until(`document.querySelector("#pair-ticket")?.value.startsWith("wisp1:")`);
    await page.evaluate(
      `window.violations = []; document.addEventListener("securitypolicyviolation", (e) => violations.push(e.violatedDirective))`,
    );
    await page.fill("#pair-name", MARKUP);
    await page.fill("#pair-core", MARKUP);
    await page.click('[data-pair="ticket"]');
    await page.until(`document.querySelector("#new-cwd")`);
    await page.fill("#new-cwd", dir.path);
    await page.click('form.new button[type="submit"]');
    await page.until(`!document.querySelector("#session").hidden`);
    await page.fill("#prompt", `markup ${MARKUP}`);
    await page.click("[data-send]");
    await page.until(`document.querySelector("#turns .message")?.textContent.includes("click me")`);
    await page.click("details.tool summary");
    await page.until(
      `[...document.querySelectorAll("details.tool[open] pre.out")].some((p) => p.textContent === ${JSON.stringify(MARKUP)})`,
    );
    await page.until(`document.querySelector("#session-head .title")?.textContent.startsWith("<img src=x onerror=")`);
    expect(
      await page.evaluate<string>(`document.querySelector("#turns .prompt .c-textMute")?.textContent`),
    ).toStartWith(` from <img src=x onerror=`);
    expect(await page.evaluate<string>(`document.querySelector("#turns .prompt-text").textContent`)).toBe(
      `markup ${MARKUP}`,
    );
    expect(await page.evaluate<string[]>(ELEMENTS)).toEqual([]);

    await page.click('[data-go="sessions"]');
    await page.until(`document.querySelector(".row-title")?.textContent.startsWith("<img src=x onerror=")`);
    expect(await page.evaluate<string[]>(ELEMENTS)).toEqual([]);
    await page.click('[data-go="cores"]');
    await page.until(`document.body.textContent.includes(${JSON.stringify(MARKUP)})`);
    expect(await page.evaluate<string[]>(ELEMENTS)).toEqual([]);

    await Bun.sleep(300);
    expect(await page.evaluate<unknown>("window.pwned")).toBeUndefined();
    expect(await page.evaluate<string[]>("window.violations")).toEqual([]);
    expect(page.logs.filter((l) => /Content.Security.Policy|exception|^error/i.test(l))).toEqual([]);
  },
);

test.skipIf(!BROWSER)(
  "a ticket in the link leaves the address before the start can fail, and a failed start says so",
  async () => {
    dir = tempDir();
    const { out } = await builtWeb(BROWSER!);
    const server = serveWeb(out, 0);
    stops.push(() => server.stop(true));
    const origin = `http://127.0.0.1:${server.port}`;
    const page = await launch(BROWSER!);
    stops.push(() => page.close());
    await page.beforeLoad(`IDBObjectStore.prototype.get = () => { throw new Error("the store broke") }`);
    await page.goto(`${origin}/#wisp1:AAAA`);
    await page.until(`document.querySelector(".boot-failed")`);
    expect(await page.evaluate<string>(`document.querySelector(".boot-failed").textContent`)).toBe(
      "wisp could not start here: the store broke",
    );
    expect(await page.evaluate<string>("location.href")).toBe(`${origin}/`);
  },
);
