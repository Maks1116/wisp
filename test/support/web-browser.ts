import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

type Call = <T>(method: string, params?: object) => Promise<T>;

/**
 * Waits for a built-in content blocker (Helium ships uBlock Origin) to finish starting: it reloads
 * every tab that loaded before it was ready, and holds new connections meanwhile.
 */
async function settled(call: Call) {
  const extension = async () =>
    (await call<{ targetInfos: { url: string }[] }>("Target.getTargets")).targetInfos.some((t) => t.url.startsWith("chrome-extension://"));
  for (const end = Date.now() + 3000; Date.now() < end && !(await extension()); ) await Bun.sleep(50);
  if (await extension()) await Bun.sleep(Number(process.env.WISP_BROWSER_SETTLE ?? 2000));
}

/**
 * A headless Chromium of our own, driven over the DevTools protocol with no library: a temp
 * profile, a 390 px wide phone viewport, and the page's console and CSP reports collected.
 */
export async function launch(path: string) {
  const profile = mkdtempSync(join(tmpdir(), "wisp-browser-"));
  const proc = Bun.spawn(
    [path, "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--disable-extensions", "--disable-sync", "--disable-background-networking", "--mute-audio", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "about:blank"],
    { stdout: "ignore", stderr: "pipe" },
  );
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
  const registrations: { registrationId: string; scopeURL: string; isDeleted: boolean }[] = [];
  const logs: string[] = [];
  let paused: ((stack: string) => void) | undefined;
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id) {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.error) w?.reject(new Error(m.error.message));
      else w?.resolve(m.result);
    } else if (m.method === "Debugger.paused") paused?.(m.params.callFrames.map((f: { functionName: string; location: { lineNumber: number } }) => `${f.functionName}:${f.location.lineNumber}`).join(" < "));
    else if (m.method === "ServiceWorker.workerRegistrationUpdated") registrations.push(...m.params.registrations);
    else if (m.method === "Log.entryAdded") logs.push(`${m.params.entry.level}: ${m.params.entry.text}`);
    else if (m.method === "Runtime.exceptionThrown") logs.push(`exception: ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`);
    else if (/^(Page|Inspector|Target)\./.test(m.method ?? "") && !/lifecycle|frameStoppedLoading|domContent|loadEvent|frameStartedLoading/.test(m.method)) logs.push(`${m.method}: ${JSON.stringify(m.params).slice(0, 300)}`);
    else if (m.method === "Runtime.consoleAPICalled") logs.push(`console.${m.params.type}: ${m.params.args.map((a: { value?: unknown; description?: string }) => a.value ?? a.description).join(" ")}`);
  };
  const call = <T = Record<string, unknown>>(method: string, params: object = {}, sessionId?: string) =>
    new Promise<T>((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  await settled(call);
  const { targetInfos } = await call<{ targetInfos: { targetId: string; type: string }[] }>("Target.getTargets");
  const targetId = targetInfos.find((t) => t.type === "page")?.targetId ?? (await call<{ targetId: string }>("Target.createTarget", { url: "about:blank" })).targetId;
  const { sessionId } = await call<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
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
    /** A DevTools command to the page, or with `browser` to the browser itself. */
    cdp: <T = Record<string, unknown>>(method: string, params: object = {}, browser = false) => (browser ? call<T>(method, params) : call<T>(method, params, sessionId)),
    /** What the browser printed, for a failure that is the browser's own. */
    stderr: () => err,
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
      ws.close();
      proc.kill();
      await proc.exited;
      rmSync(profile, { recursive: true, force: true });
    },
  };
}
