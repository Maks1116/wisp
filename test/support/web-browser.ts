import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CANDIDATES = [
  "/opt/helium-browser-bin/helium",
  "chromium",
  "chromium-browser",
  "google-chrome-stable",
  "google-chrome",
];

/** Says in one line when the tests are skipped, so a skip never passes unseen. */
export function browserFor(file: string): string | undefined {
  const found = browserPath();
  if (!found) {
    console.warn(`${file}: SKIPPED, no Chromium-family browser found (tried WISP_BROWSER, ${CANDIDATES.join(", ")})`);
  }
  return found;
}

/** A Chromium on this machine, from WISP_BROWSER or the usual names. */
export function browserPath(): string | undefined {
  for (const c of [process.env.WISP_BROWSER, ...CANDIDATES]) {
    if (!c) continue;
    if (c.startsWith("/")) {
      if (Bun.file(c).size > 0) return c;
    } else if (Bun.which(c)) {
      return Bun.which(c)!;
    }
  }
  return undefined;
}

type Call = <T>(method: string, params?: object, sessionId?: string) => Promise<T>;

/** Turns off every extension the browser ships with: Helium's uBlock Origin stalls a page's first requests. */
async function quiet(call: Call) {
  const { targetInfos } = await call<{ targetInfos: { targetId: string; type: string }[] }>("Target.getTargets");
  let targetId = targetInfos.find((t) => t.type === "page")?.targetId;
  targetId ??= (await call<{ targetId: string }>("Target.createTarget", { url: "about:blank" })).targetId;
  const { sessionId } = await call<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
  const run = (expression: string) =>
    call<{ result: { value?: unknown } }>(
      "Runtime.evaluate",
      { expression, awaitPromise: true, returnByValue: true },
      sessionId,
    ).then((r) => r.result?.value);
  await call("Page.navigate", { url: "chrome://extensions/" }, sessionId);
  const ready = `location.href.startsWith("chrome://extensions") && !!globalThis.chrome?.management`;
  const end = Date.now() + 5000;
  while (Date.now() < end && !(await run(ready))) await Bun.sleep(20);
  const off = await run(`new Promise((done) => chrome.management.getAll((all) => {
    const on = all.filter((e) => e.enabled && e.type === "extension");
    const offs = on.map((e) => new Promise((r) => chrome.management.setEnabled(e.id, false, r)));
    Promise.all(offs).then(() => done(all.filter((e) => e.enabled).length));
  }))`);
  if (typeof off !== "number") throw new Error("the browser's extensions page did not answer");
  await call("Page.navigate", { url: "about:blank" }, sessionId);
  await call("Target.detachFromTarget", { sessionId });
}

type Browser = {
  call: Call & ((method: string, params?: object, sessionId?: string) => Promise<never>);
  listen(sessionId: string, on: (m: { method: string; params: any }) => void): () => void;
  stderr(): string;
  profile: string;
};

let running: Promise<Browser> | undefined;

/** One headless Chromium per test process: starting one costs seconds every time. */
async function start(path: string): Promise<Browser> {
  const profile = mkdtempSync(join(tmpdir(), "wisp-browser-"));
  const args = [
    path,
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--disable-extensions",
    "--disable-sync",
    "--disable-background-networking",
    "--mute-audio",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "about:blank",
  ];
  // bun test runs no exit handlers, so a shell it does not know of ends the browser and its
  // profile once the test process is gone and stdin closes.
  const watched = [
    "exec 3<&0",
    "(",
    '"$@" & b=$!',
    "read -r _ <&3",
    'kill "$b"',
    'wait "$b"',
    `rm -rf '${profile}'`,
    ") &",
    "wait",
  ].join("\n");
  const command = process.platform === "win32" ? args : ["setsid", "sh", "-c", watched, "sh", ...args];
  const proc = Bun.spawn(command, {
    stdin: "pipe",
    stdout: "ignore",
    stderr: "pipe",
  });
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
    for (let r = await reader.read(); !r.done; r = await reader.read()) {
      err += decoder.decode(r.value);
    }
  })();
  const ws = new WebSocket(endpoint);
  await new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = j;
  });
  let next = 1;
  const waiting = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  const listeners = new Map<string, (m: { method: string; params: any }) => void>();
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id) {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.error) {
        w?.reject(new Error(m.error.message));
      } else {
        w?.resolve(m.result);
      }
    } else if (m.sessionId) {
      listeners.get(m.sessionId)?.(m);
    }
  };
  const call = <T = Record<string, unknown>>(method: string, params: object = {}, sessionId?: string) =>
    new Promise<T>((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  await quiet(call);
  return {
    call: call as Browser["call"],
    listen: (id, on) => {
      listeners.set(id, on);
      return () => void listeners.delete(id);
    },
    stderr: () => err,
    profile,
  };
}

let built: Promise<{ out: string; sizes: Record<string, number> }> | undefined;

/** Built once per test process, beside the browser's profile so it goes with it. Tests only read it. */
export async function builtWeb(path: string) {
  built ??= (async () => {
    running ??= start(path);
    const out = join((await running).profile, "wisp-web");
    const { buildWeb } = await import("../../src/web/build.ts");
    return { out, sizes: await buildWeb(out) };
  })();
  return built;
}

/** A page in a browser context of its own, so nothing it stores outlives it, at a phone's viewport. */
export async function launch(path: string) {
  running ??= start(path);
  const browser = await running;
  const call = browser.call as <T = Record<string, unknown>>(
    method: string,
    params?: object,
    sessionId?: string,
  ) => Promise<T>;
  const { browserContextId } = await call<{ browserContextId: string }>("Target.createBrowserContext", {
    disposeOnDetach: false,
  });
  const { targetId } = await call<{ targetId: string }>("Target.createTarget", {
    url: "about:blank",
    browserContextId,
  });
  const { sessionId } = await call<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
  const registrations: { registrationId: string; scopeURL: string; isDeleted: boolean }[] = [];
  const logs: string[] = [];
  let paused: ((stack: string) => void) | undefined;
  const unlisten = browser.listen(sessionId, (m) => {
    if (m.method === "Debugger.paused") {
      const frames = m.params.callFrames as { functionName: string; location: { lineNumber: number } }[];
      paused?.(frames.map((f) => `${f.functionName}:${f.location.lineNumber}`).join(" < "));
    } else if (m.method === "ServiceWorker.workerRegistrationUpdated") {
      registrations.push(...(m.params.registrations as typeof registrations));
    } else if (m.method === "Log.entryAdded") {
      const entry = m.params.entry as { level: string; text: string };
      logs.push(`${entry.level}: ${entry.text}`);
    } else if (m.method === "Runtime.exceptionThrown") {
      const d = m.params.exceptionDetails as { text: string; exception?: { description?: string } };
      logs.push(`exception: ${d.exception?.description ?? d.text}`);
    } else if (
      /^(Page|Inspector|Target)\./.test(m.method ?? "") &&
      !/lifecycle|frameStoppedLoading|domContent|loadEvent|frameStartedLoading/.test(m.method)
    ) {
      logs.push(`${m.method}: ${JSON.stringify(m.params).slice(0, 300)}`);
    } else if (m.method === "Runtime.consoleAPICalled") {
      const args = m.params.args as { value?: unknown; description?: string }[];
      logs.push(`console.${m.params.type}: ${args.map((a) => a.value ?? a.description).join(" ")}`);
    }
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
    /** With `toBrowser`, to the browser for this page's context. */
    cdp: <T = Record<string, unknown>>(method: string, params: object = {}, toBrowser = false) =>
      toBrowser ? call<T>(method, { ...params, browserContextId }) : call<T>(method, params, sessionId),
    stderr: browser.stderr,
    goto: (url: string) => on("Page.navigate", { url }),
    /** Freezes the page as a phone does a tab in the background, or wakes it. */
    lifecycle: (state: "frozen" | "active") => on("Page.setWebLifecycleState", { state }),
    beforeLoad: (source: string) => on("Page.addScriptToEvaluateOnNewDocument", { source }),
    evaluate,
    /** Polls `expression` in the page until it is truthy. */
    async until(expression: string, ms = 10_000) {
      for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) {
        if (await evaluate(`!!(${expression})`).catch(() => false)) return;
      }
      const text = await evaluate<string>("document.body.innerText").catch(() => "?");
      throw new Error(`the page never had ${expression}. Text: ${text}\nLogs: ${logs.join("\n")}`);
    },
    click: (selector: string) => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`),
    /** Types into a field as a person would, so its input listeners run. */
    fill: (selector: string, text: string) =>
      evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        el.focus();
        el.value = ${JSON.stringify(text)};
        el.dispatchEvent(new Event("input", { bubbles: true }));
      })()`),
    async screenshot(file: string) {
      const { data } = await on("Page.captureScreenshot", { format: "png" });
      writeFileSync(file, Buffer.from(data as string, "base64"));
    },
    /** Where the page's script is right now, for a page that stopped answering. */
    async stack() {
      await on("Debugger.enable");
      const got = new Promise<string>((r) => {
        paused = r;
      });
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
