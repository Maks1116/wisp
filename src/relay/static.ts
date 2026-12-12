import { realpathSync, statSync } from "node:fs";
import { join, normalize, sep } from "node:path";

/**
 * Headers for every answer of a relay that serves a client holding keys: scripts and connections
 * to this origin only, no framing, no referrer, no type guessing.
 */
export function securityHeaders(host: string | null): Record<string, string> {
  const own = host && /^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(host) ? ` wss://${host}` : "";
  return {
    "Content-Security-Policy": [
      "default-src 'none'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data: blob:",
      "font-src 'self'",
      "manifest-src 'self'",
      `connect-src 'self'${own}`,
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join("; "),
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
}

/**
 * A file from `root` for a GET or HEAD of `pathname`: `/` and folders give their `index.html`,
 * never a listing. Anything that resolves outside `root`, through `..`, an encoded slash or a link,
 * is not found.
 */
export function serveStatic(root: string, request: Request, pathname: string): Response {
  const headers = securityHeaders(request.headers.get("host"));
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("not allowed\n", { status: 405, headers: { ...headers, Allow: "GET, HEAD" } });
  const missing = () => new Response("not found\n", { status: 404, headers });
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return missing();
  }
  if (decoded.includes("\0") || decoded.includes("\\") || decoded.split("/").includes("..")) return missing();
  let base: string;
  let path: string;
  try {
    base = realpathSync(root);
    path = realpathSync(join(base, normalize(decoded)));
    if (path !== base && !path.startsWith(base + sep)) return missing();
    if (statSync(path).isDirectory()) path = realpathSync(join(path, "index.html"));
    if (!path.startsWith(base + sep) || !statSync(path).isFile()) return missing();
  } catch {
    return missing();
  }
  const file = Bun.file(path);
  const html = path.endsWith(".html");
  return new Response(request.method === "HEAD" ? null : file, {
    headers: { ...headers, "Content-Type": file.type || "application/octet-stream", "Cache-Control": html ? "no-cache" : "public, max-age=3600" },
  });
}
