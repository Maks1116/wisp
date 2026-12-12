import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { remoteLayer } from "../src/core/remote.ts";
import { buildWeb } from "../src/web/build.ts";
import { serveWeb } from "../src/web/serve.ts";
import { decodeTicket, encodeTicket } from "../src/wire/pairing.ts";
import { startFake, tempDir, type FakeCore, type Watched } from "./support/harness.ts";
import { relay } from "./support/relay.ts";
import { tcpProxy } from "./support/tcp-proxy.ts";
import { browserPath, launch } from "./support/web-browser.ts";

setDefaultTimeout(90_000);

const BROWSER = browserPath();
let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;
const stops: (() => unknown)[] = [];

afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
  await fake?.core.stop();
  fake = undefined;
  dir?.[Symbol.dispose]();
});

const ended = (n: number) => `document.querySelectorAll("#turns .turn").length === ${n} && !document.querySelector("#turns .end.working")`;

async function until(check: () => boolean, ms = 5000) {
  for (const end = Date.now() + ms; !check(); await Bun.sleep(10)) if (Date.now() > end) throw new Error("timed out");
}

/** A browser of our own, its page on `origin`'s start. */
async function phone(origin: string) {
  const page = await launch(BROWSER!);
  stops.push(() => page.close());
  return page;
}

type Page = Awaited<ReturnType<typeof phone>>;

/** Pairs by the ticket in the link, opens a new session, gets an answer and approves a write. */
async function pairPromptApprove(page: Page, origin: string, ticket: string, cwd: string) {
  await page.goto(`${origin}/?pair#${ticket}`);
  await page.until(`document.querySelector("#pair-ticket")?.value.startsWith("wisp1:")`);
  expect(await page.evaluate<string>("location.href")).toBe(`${origin}/`);
  await page.fill("#pair-name", "test phone");
  await page.click('[data-pair="ticket"]');
  await page.until(`document.querySelector(".conn.connected")`);
  await page.until(`document.querySelector("#new-cwd")`);
  await page.fill("#new-cwd", cwd);
  await page.click('form.new button[type="submit"]');
  await page.until(`!document.querySelector("#session").hidden`);
  await page.fill("#prompt", "hello");
  await page.click("[data-send]");
  await page.until(`document.querySelector("#turns .message")?.textContent === "Hello"`);
  await page.until(ended(1));
  await page.fill("#prompt", "write");
  await page.click("[data-send]");
  await page.until(`document.querySelector(".choice.allow")`);
}

/** The built page, then a core with `remote` settings, which may name a relay serving that page. */
async function built() {
  dir = tempDir();
  const out = join(dir.path, "web");
  const sizes = await buildWeb(out);
  expect(sizes["app.js"]!).toBeLessThan(200 * 1024);
  return out;
}

async function core(remote: object) {
  fake = await startFake(join(dir.path, "core"), { remote, remoteLayer: remoteLayer({ handshakeMs: 4000, relayBackoff: { minMs: 30, maxMs: 200 } }) });
  return fake.client();
}

const ticketOf = async (owner: Watched) => ((await owner.request({ type: "create_ticket" })) as unknown as { ticket: string }).ticket;

test.skipIf(!BROWSER)("on a phone-sized page from a relay: pair by ticket link, prompt, approve, lose the connection and resume", async () => {
  const out = await built();
  const rr = relay({ files: out });
  stops.push(() => rr.stop());
  const owner2 = await core({ relay: rr.url });
  await until(() => rr.cores().length === 1);

  const proxy = await tcpProxy(Number(new URL(rr.url).port));
  stops.push(proxy.stop);
  const origin = `http://127.0.0.1:${proxy.port}`;
  const t = decodeTicket(await ticketOf(owner2))!;
  const relayed = t.addresses.filter((a) => a.includes("/c/")).map((a) => a.replace(new URL(rr.url).host, `127.0.0.1:${proxy.port}`));
  expect(relayed.length).toBe(1);
  const ticket = encodeTicket({ ...t, addresses: [...t.addresses.filter((a) => !a.includes("/c/")), ...relayed] });

  const page = await phone(origin);
  await pairPromptApprove(page, origin, ticket, dir.path);
  const shot = join(dir.path, "phone.png");
  await page.screenshot(shot);
  if (process.env.WISP_SHOT) copyFileSync(shot, process.env.WISP_SHOT);
  await page.click(".choice.allow");
  await page.until(ended(2));
  expect(await page.evaluate<string>(`document.querySelector(".question .c-textMute").textContent`)).toStartWith("answered: ");

  const { sessions } = await owner2.request({ type: "list_sessions" });
  await page.evaluate(`window.seen = []; new MutationObserver(() => seen.push(document.querySelector(".conn")?.className)).observe(document.querySelector("#top"), { childList: true })`);
  proxy.cut();
  await page.until(`seen.some((c) => c && !c.includes("connected"))`);
  await owner2.request({ type: "prompt", session: sessions[0]!.id, text: "count 3" });
  await page.until(`document.querySelector(".conn.connected")`, 20_000);
  await page.until(ended(3));
  expect(await page.evaluate<string[]>(`[...document.querySelectorAll("#turns .prompt-text")].map((e) => e.textContent)`)).toEqual(["hello", "write", "count 3"]);
  expect(page.logs.filter((l) => /Content.Security.Policy|exception|^error/i.test(l))).toEqual([]);
});

test.skipIf(!BROWSER)("from wisp web on this machine the page dials the core's own address", async () => {
  const out = await built();
  const owner = await core({ listen: "127.0.0.1:0" });
  const server = serveWeb(out, 0);
  stops.push(() => server.stop(true));
  const origin = `http://127.0.0.1:${server.port}`;
  const page = await phone(origin);
  await pairPromptApprove(page, origin, await ticketOf(owner), dir.path);
  await page.click(".choice.allow");
  await page.until(ended(2));
  expect(await page.evaluate<string>(`document.querySelector(".conn").textContent`)).toBe("on 127.0.0.1");
  expect(page.logs.filter((l) => /Content.Security.Policy|exception|^error/i.test(l))).toEqual([]);
});

test.skipIf(!BROWSER)("pairing by code keeps the core's key only after the person says the core showed the same code", async () => {
  const out = await built();
  const owner = await core({ listen: "127.0.0.1:0" });
  const address = (await owner.request({ type: "core_info" })).remote!.address!;
  const server = serveWeb(out, 0);
  stops.push(() => server.stop(true));
  const page = await phone(`http://127.0.0.1:${server.port}`);
  await page.goto(`http://127.0.0.1:${server.port}/`);
  for (const answer of ["no", "yes"]) {
    await page.until(`document.querySelector("#pair-address")`);
    await page.fill("#pair-address", address);
    await page.click('[data-pair="code"]');
    await page.until(`document.querySelector(".big-code")`);
    const shown = await page.evaluate<string>(`document.querySelector(".big-code").textContent`);
    await until(() => owner.statuses.some((s) => s.type === "devices" && s.pending.length > 0));
    const waiting = owner.statuses.flatMap((s) => (s.type === "devices" ? s.pending : [])).at(-1)!;
    expect(shown).toBe(`${waiting.code.slice(0, 4)} ${waiting.code.slice(4)}`);
    await owner.request({ type: "approve_device", pending: waiting.pending, name: "phone" } as never);
    await page.until(`document.querySelector('[data-confirm="${answer}"]')`);
    expect(await page.evaluate<string>(`document.querySelector("#main p:not(.big-code)").textContent`)).toBe(`Did 127.0.0.1 show ${shown}, and did you approve it there?`);
    await page.click(`[data-confirm="${answer}"]`);
    if (answer === "no") {
      await page.until(`document.querySelector("[role=alert]")`);
      expect(await page.evaluate<string>(`document.querySelector("[role=alert]").textContent`)).toBe("nothing was stored. Something answered at that address that was not your core, or the codes differed");
      expect(await page.evaluate<number>(`new Promise((r) => { const o = indexedDB.open("wisp"); o.onsuccess = () => { const g = o.result.transaction("kv").objectStore("kv").get("cores"); g.onsuccess = () => r((g.result ?? []).length); }; })`)).toBe(0);
      owner.statuses.length = 0;
      const { devices } = (await owner.request({ type: "list_devices" })) as unknown as { devices: { id: string }[] };
      for (const d of devices) await owner.request({ type: "revoke_device", device: d.id });
    }
  }
  await page.until(`document.querySelector(".conn.connected")`);
});
