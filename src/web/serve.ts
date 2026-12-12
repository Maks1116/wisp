import { existsSync } from "node:fs";
import { join, normalize } from "node:path";
import { buildWeb, WEB_OUT } from "./build.ts";

/**
 * What the page may do when served from this machine: scripts, styles and pictures from itself,
 * connections to itself and to a core's `ws://` or `wss://` address. Nothing inline, no eval.
 */
export const LOCAL_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' ws: wss:; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

/** Serves the built folder on loopback only. */
export function serveWeb(folder: string, port: number) {
  return Bun.serve({
    hostname: "127.0.0.1",
    port,
    fetch(request) {
      const path = new URL(request.url).pathname;
      const name = path === "/" ? "index.html" : normalize(path).replace(/^\/+/, "");
      const file = join(folder, name);
      const type = TYPES[name.slice(name.lastIndexOf("."))];
      if (name.includes("..") || !type || !existsSync(file)) return new Response("not found", { status: 404 });
      const body = name === "index.html" ? Bun.file(file).text().then((t) => t.replace("<head>", '<head>\n<meta name="wisp-served" content="local">')) : Promise.resolve(Bun.file(file));
      return body.then((b) => new Response(b, {
        headers: {
          "content-type": type,
          "content-security-policy": LOCAL_CSP,
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer",
          "cache-control": "no-cache",
        },
      }));
    },
  });
}

export const WEB_USAGE = "usage: wisp web [--port N]   build the web client and serve it on 127.0.0.1";

/** `wisp web`: builds into dist/web, the folder a relay can serve too, and serves it here. */
export async function webCommand(argv: string[]): Promise<number> {
  let port = 7430;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--port" && /^\d+$/.test(argv[i + 1] ?? "")) port = Number(argv[++i]);
    else return console.error(WEB_USAGE), 2;
  }
  await buildWeb(WEB_OUT);
  const server = serveWeb(WEB_OUT, port);
  console.log(`wisp web: http://127.0.0.1:${server.port}/ (from ${WEB_OUT})`);
  await new Promise(() => {});
  return 0;
}
