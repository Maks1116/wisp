import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CANDIDATES = ["/opt/helium-browser-bin/helium", "chromium", "chromium-browser", "google-chrome-stable", "google-chrome"];

/** A Chromium on this machine, from WISP_BROWSER or the usual names. Undefined when there is none. */
/**
 * The browser for `file`'s tests, or undefined after saying in one line that they are skipped, so
 * a skip never passes unseen for coverage.
 */
export function browserFor(file: string): string | undefined {
  const found = browserPath();
  if (!found) console.warn(`${file}: SKIPPED, no Chromium-family browser found (tried WISP_BROWSER, ${CANDIDATES.join(", ")})`);
  return found;
}

export function browserPath(): string | undefined {
  for (const c of [process.env.WISP_BROWSER, ...CANDIDATES]) if (c && (c.startsWith("/") ? Bun.file(c).size > 0 : Bun.which(c))) return c.startsWith("/") ? c : Bun.which(c)!;
  return undefined;
}

type Call = <T>(method: string, params?: object, sessionId?: string) => Promise<T>;

/**
 * Turns off every extension the browser ships with, from its own extensions page. Helium ships
 * uBlock Origin, which sees every request, holds them all while it starts, and stalls a page's
 * first ones for seconds at a time afterwards: waiting it out cost seconds per test.
 */
async function quiet(call: Call) {
  const { targetInfos } = await call<{ targetInfos: { targetId: string; type: string }[] }>("Target.getTargets");
  const targetId = targetInfos.find((t) => t.type === "page")?.targetId ?? (await call<{ targetId: string }>("Target.createTarget", { url: "about:blank" })).targetId;
  const { sessionId } = await call<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
  const run = (expression: string) => call<{ result: { value?: unknown } }>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId).then((r) => r.result?.value);
  await call("Page.navigate", { url: "chrome://extensions/" }, sessionId);
  for (const end = Date.now() + 5000; Date.now() < end && !(await run(`location.href.startsWith("chrome://extensions") && !!globalThis.chrome?.management`)); ) await Bun.sleep(20);
  const off = await run(`new Promise((done) => chrome.management.getAll((all) => Promise.all(all.filter((e) => e.enabled && e.type === "extension").map((e) => new Promise((r) => chrome.management.setEnabled(e.id, false, r)))).then(() => done(all.filter((e) => e.enabled).length))))`);
  if (typeof off !== "number") throw new Error("the browser's extensions page did not answer");
  await call("Page.navigate", { url: "about:blank" }, sessionId);
  await call("Target.detachFromTarget", { sessionId });
}

type Browser = { call: Call & ((method: string, params?: object, sessionId?: string) => Promise<never>); listen(sessionId: string, on: (m: { method: string; params: any }) => void): () => void; stderr(): string; profile: string };

let running: Promise<Browser> | undefined;

/**
 * One headless Chromium per test process, started at the first `launch` and ended with the
 * process: starting one and waiting for its content blocker costs seconds every time.
 */
async function start(path: string): Promise<Browser> {
  const profile = mkdtempSync(join(tmpdir(), "wisp-browser-"));
  const args = [path, "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--disable-extensions", "--disable-sync", "--disable-background-networking", "--mute-audio", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "about:blank"];
  // bun test runs no exit handlers, and a parallel worker's end kills its own children. So a shell
  // it does not know of holds the browser and ends it, profile and all, once the test process is
  // gone and its end of stdin closes.
  const watched = ["exec 3<&0", "(", '"$@" & b=$!', "read -r _ <&3", 'kill "$b"', 'wait "$b"', `rm -rf '${profile}'`, ") &", "wait"].join("\n");
  const proc = Bun.spawn(process.platform === "win32" ? args : ["setsid", "sh", "-c", watched, "sh", ...args], { stdin: "pipe", stdout: "ignore", stderr: "pipe" });
  let err = "";
  const decoder = new TextDecoder();
  const reader = proc.stderr.getReader();
  let endpoint: string | undefined;
  for (const end = Date.now() + 15_000; !endpoint && Date.now() < end; ) {
    const { value, done } = await reader.read();
    if (done) break;
    err += decoder.decode(value);
    endpoint = /DevTools listening on (ws:\/\/\S+)/.exec(err)?.[1];
  }
  if (!endpoint) throw new Error(`the browser did not start: ${err.slice(-500)}`);
  void (async () => {
    for (let r = await reader.read(); !r.done; r = await reader.read()) err += decoder.decode(r.value);
  })();
  const ws = new WebSocket(endpoint);
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  let next = 1;
  const waiting = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  const listeners = new Map<string, (m: { method: string; params: any }) => void>();
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id) {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.error) w?.reject(new Error(m.error.message));
      else w?.resolve(m.result);
    } else if (m.sessionId) listeners.get(m.sessionId)?.(m);
  };
  const call = <T = Record<string, unknown>>(method: string, params: object = {}, sessionId?: string) =>
    new Promise<T>((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  await quiet(call);
  return { call: call as Browser["call"], listen: (id, on) => (listeners.set(id, on), () => void listeners.delete(id)), stderr: () => err, profile };
}

let built: Promise<{ out: string; sizes: Record<string, number> }> | undefined;

/**
 * The page built once per test process, beside the browser's profile so it goes with it: every
 * build is the same, and each took a quarter of a second. Tests only read it.
 */
export async function builtWeb(path: string) {
  built ??= (async () => {
    const out = join((await (running ??= start(path))).profile, "wisp-web");
    return { out, sizes: await (await import("../../src/web/build.ts")).buildWeb(out) };
  })();
  return built;
}

/**
 * A page of the test process's headless Chromium, driven over the DevTools protocol with no
 * library: in a browser context of its own, so nothing it stores outlives it, at a 390 px wide
 * phone viewport, with the page's console and CSP reports collected.
 */
export async function launch(path: string) {
  running ??= start(path);
  const browser = await running;
  const call = browser.call as <T = Record<string, unknown>>(method: string, params?: object, sessionId?: string) => Promise<T>;
  const { browserContextId } = await call<{ browserContextId: string }>("Target.createBrowserContext", { disposeOnDetach: false });
  const { targetId } = await call<{ targetId: string }>("Target.createTarget", { url: "about:blank", browserContextId });
  const { sessionId } = await call<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
  const registrations: { registrationId: string; scopeURL: string; isDeleted: boolean }[] = [];
  const logs: string[] = [];
  let paused: ((stack: string) => void) | undefined;
  const unlisten = browser.listen(sessionId, (m) => {
    if (m.method === "Debugger.paused") paused?.((m.params.callFrames as { functionName: string; location: { lineNumber: number } }[]).map((f) => `${f.functionName}:${f.location.lineNumber}`).join(" < "));
    else if (m.method === "ServiceWorker.workerRegistrationUpdated") registrations.push(...(m.params.registrations as typeof registrations));
    else if (m.method === "Log.entryAdded") logs.push(`${(m.params.entry as { level: string }).level}: ${(m.params.entry as { text: string }).text}`);
    else if (m.method === "Runtime.exceptionThrown") {
      const d = m.params.exceptionDetails as { text: string; exception?: { description?: string } };
      logs.push(`exception: ${d.exception?.description ?? d.text}`);
    } else if (/^(Page|Inspector|Target)\./.test(m.method ?? "") && !/lifecycle|frameStoppedLoading|domContent|loadEvent|frameStartedLoading/.test(m.method)) logs.push(`${m.method}: ${JSON.stringify(m.params).slice(0, 300)}`);
    else if (m.method === "Runtime.consoleAPICalled") logs.push(`console.${m.params.type}: ${(m.params.args as { value?: unknown; description?: string }[]).map((a) => a.value ?? a.description).join(" ")}`);
  });
  const on = (method: string, params: object = {}) => call(method, params, sessionId);
  await call("Target.activateTarget", { targetId });
  await on("Emulation.setFocusEmulationEnabled", { enabled: true });
  await on("Page.enable");
  await on("Runtime.enable");
  await on("Log.enable");
  await on("Inspector.enable");
  await on("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

  const evaluate = async <T>(expression: string): Promise<T> => {
    const r = await on("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    const details = r.exceptionDetails as { exception?: { description?: string } } | undefined;
    if (details) throw new Error(details.exception?.description ?? "the page threw");
    return (r.result as { value: T }).value;
  };
  return {
    logs,
    /** Worker registrations as the browser reported them, once `ServiceWorker.enable` was sent. */
    registrations,
    /** A DevTools command to the page, or with `toBrowser` to the browser, for this page's context. */
    cdp: <T = Record<string, unknown>>(method: string, params: object = {}, toBrowser = false) => (toBrowser ? call<T>(method, { ...params, browserContextId }) : call<T>(method, params, sessionId)),
    /** What the browser printed, for a failure that is the browser's own. */
    stderr: browser.stderr,
    goto: (url: string) => on("Page.navigate", { url }),
    /** Freezes the page as a phone does a tab in the background, or wakes it: its timers stop meanwhile. */
    lifecycle: (state: "frozen" | "active") => on("Page.setWebLifecycleState", { state }),
    /** Runs `source` in every page this tab loads from now on, before the page's own script. */
    beforeLoad: (source: string) => on("Page.addScriptToEvaluateOnNewDocument", { source }),
    evaluate,
    /** Polls `expression` in the page until it is truthy. */
    async until(expression: string, ms = 10_000) {
      for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await evaluate(`!!(${expression})`).catch(() => false)) return;
      throw new Error(`the page never had ${expression}. Text: ${await evaluate<string>("document.body.innerText").catch(() => "?")}\nLogs: ${logs.join("\n")}`);
    },
    click: (selector: string) => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`),
    /** Types into a field as a person would, so its input listeners run. */
    fill: (selector: string, text: string) =>
      evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event("input", { bubbles: true })); })()`),
    async screenshot(file: string) {
      const { data } = await on("Page.captureScreenshot", { format: "png" });
      writeFileSync(file, Buffer.from(data as string, "base64"));
    },
    /** Where the page's script is right now: for a page that stopped answering. */
    async stack() {
      await on("Debugger.enable");
      const got = new Promise<string>((r) => (paused = r));
      await on("Debugger.pause");
      const s = await got;
      await on("Debugger.resume");
      return s;
    },
    async close() {
      unlisten();
      await call("Target.disposeBrowserContext", { browserContextId });
    },
  };
}
