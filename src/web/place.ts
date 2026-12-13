import { wsUrl } from "../client/channel.ts";
import { dialFailure as failure } from "../client/failures.ts";

/** `local`: served by `wisp web` on this machine, whose policy lets the page dial a core's own address. */
export type Page = { protocol: string; host: string; local: boolean };

export const isLocal = (page: Page) => page.local;

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
};

/**
 * From a relay only that relay's own `wss://` addresses, because the page's Content-Security-Policy
 * allows connections to its own origin alone. `refusal` says why none is left.
 */
export function dialable(addresses: string[], page: Page): { urls: string[]; refusal?: string } {
  if (isLocal(page)) {
    const urls = addresses.filter((a) => /^wss?:\/\//.test(a));
    return urls.length ? { urls } : { urls, refusal: "The ticket names no address to dial." };
  }
  const own = page.protocol === "http:" ? "ws://" : "wss://";
  const urls = addresses.filter((a) => a.startsWith(own) && hostOf(a) === page.host && /\/c\/[0-9a-f]{64}$/.test(a));
  if (urls.length) return { urls };
  const relays = [...new Set(addresses.filter((a) => /\/c\/[0-9a-f]{64}$/.test(a)).map(hostOf))];
  if (relays.length) return { urls, refusal: `Open this page from ${relays[0]}, which reaches that computer.` };
  return { urls, refusal: "That computer has no relay: set [remote] relay there, or use the terminal client." };
}

/** A ticket carried in the link's fragment, `#wisp1:...`, which the browser never sends to the server. */
export function ticketFromHash(hash: string): string | undefined {
  let text = hash.replace(/^#/, "");
  try {
    text = decodeURIComponent(text);
  } catch {
    return undefined;
  }
  text = text.replace(/^(ticket|pair)=/, "").trim();
  return text.startsWith("wisp1:") ? text : undefined;
}

/**
 * Where to pair by code. From a relay: the core's key, 64 hex characters, as its settings show it.
 * From this machine: `host:port` or a `ws://` address as well. `key` is pinned when dialling.
 */
export function codeAddress(input: string, page: Page): { url?: string; key?: string; refusal?: string } {
  const text = input.trim();
  if (/^[0-9a-fA-F]{64}$/.test(text))
    return isLocal(page)
      ? { refusal: "Give its address, such as 192.168.1.20:7420." }
      : {
          url: `${page.protocol === "http:" ? "ws" : "wss"}://${page.host}/c/${text.toLowerCase()}`,
          key: text.toLowerCase(),
        };
  if (!isLocal(page)) return { refusal: "Give its key: 64 characters, under Remote in its settings." };
  return text ? { url: wsUrl(text) } : { refusal: "Give its address, such as 192.168.1.20:7420." };
}

/** A direct address's host says more than a relay's, so it names a core before the key's start does. */
export function coreNameFor(addresses: string[], taken: string[]): string {
  const direct = addresses.find((a) => !/\/c\/[0-9a-f]{64}$/.test(a));
  const key = addresses.map((a) => /\/c\/([0-9a-f]{64})$/.exec(a)?.[1]).find(Boolean);
  const host = direct
    ? hostOf(direct)
        .replace(/:\d+$/, "")
        .replace(/^\[|\]$/g, "")
    : "";
  const base = host || (key ? `computer ${key.slice(0, 6)}` : "computer");
  let name = base;
  for (let n = 2; taken.includes(name); n++) name = `${base} ${n}`;
  return name;
}

export const dialFailure = (message: string) => failure(message).text;
