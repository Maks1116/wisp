import { printable } from "../wire/text.ts";

/**
 * The push services a device may name, and the only hosts the core will post to: Chrome and
 * Android (FCM), Firefox, Safari, and Edge on Windows. A leading dot takes any host under it.
 * `[remote] pushHosts` adds more.
 */
export const PUSH_HOSTS = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com", ".notify.windows.com"];

/** Why the core will not post to `endpoint`, or undefined. `testHosts` (host:port) may use http: tests only. */
export function endpointProblem(endpoint: string, extraHosts: string[] = [], testHosts: string[] = []): string | undefined {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return "a push endpoint must be an https:// address";
  }
  if (url.username || url.password) return "a push endpoint must not carry a user name";
  if (testHosts.includes(url.host)) return undefined;
  if (url.protocol !== "https:") return "a push endpoint must be an https:// address";
  // The URL parser has lowercased the name, turned an internationalised one into its xn-- form and
  // bracketed an IPv6 literal. A trailing dot is not stripped, so such a name matches nothing.
  const host = url.hostname;
  const known = [...PUSH_HOSTS, ...extraHosts.map((h) => h.toLowerCase())].some((h) => (h.startsWith(".") ? host.endsWith(h) : host === h));
  if (!known || url.port) return `${printable(host)} is not a known push service: add it to [remote] pushHosts only if you trust it`;
  return undefined;
}

/**
 * Why a post failed, in words of our own. Bun's fetch errors carry the URL in `path` and may name
 * it in their message, and the URL's path is the subscription's secret: neither is ever logged.
 */
export function failure(error: unknown): string {
  const e = error as { name?: unknown; code?: unknown };
  if (e?.name === "TimeoutError") return "it did not answer in time";
  if (typeof e?.code === "string" && /^[A-Z][A-Z_]{2,30}$/.test(e.code)) return e.code;
  return "the request failed";
}

/** Reads at most `max` bytes of an answer as text, and drops the rest unread. */
export async function readCapped(response: Response, max: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < max) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value.subarray(0, max - size));
    size += value.length;
  }
  void reader.cancel().catch(() => {});
  return new TextDecoder().decode(Buffer.concat(chunks));
}
