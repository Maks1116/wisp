import { wsUrl } from "../client/channel.ts";
import { dialFailure as failure } from "../client/failures.ts";

/**
 * Where the page was loaded from: `location`, or a stand-in in tests. `local`: served by `wisp web`
 * on this machine, which says so in the page, and whose policy lets it dial a core's own address.
 */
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
 * The addresses this page may dial. From a relay only that relay's own `wss://` ones, because the
 * page's Content-Security-Policy allows connections to its own origin alone. `refusal` says why
 * none is left, in words for the person holding the phone.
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
  if (relays.length)
    return { urls, refusal: `This computer is reached through ${relays.join(" or ")}, but this page was loaded from ${page.host} and may only connect there. Open the page from ${relays[0]} instead.` };
  return { urls, refusal: `This computer has no relay, so a page loaded from ${page.host} cannot reach it. Set [remote] relay on the computer that runs Claude, or use the terminal client.` };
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
  if (/^[0-9a-fA-F]{64}$/.test(text)) return isLocal(page) ? { refusal: "From this computer, give the address of the computer that runs Claude, such as 192.168.1.20:7420." } : { url: `${page.protocol === "http:" ? "ws" : "wss"}://${page.host}/c/${text.toLowerCase()}`, key: text.toLowerCase() };
  if (!isLocal(page)) return { refusal: "Through the relay, give the computer's key: 64 characters, shown in its settings under Remote." };
  return text ? { url: wsUrl(text) } : { refusal: "Give the address of the computer that runs Claude, such as 192.168.1.20:7420." };
}

/**
 * The name offered for a newly paired core when the person gives none: the host of a direct
 * address the ticket names, which says more than a relay, else the start of its key.
 */
export function coreNameFor(addresses: string[], taken: string[]): string {
  const direct = addresses.find((a) => !/\/c\/[0-9a-f]{64}$/.test(a));
  const key = addresses.map((a) => /\/c\/([0-9a-f]{64})$/.exec(a)?.[1]).find(Boolean);
  const host = direct ? hostOf(direct).replace(/:\d+$/, "").replace(/^\[|\]$/g, "") : "";
  const base = host || (key ? `computer ${key.slice(0, 6)}` : "computer");
  let name = base;
  for (let n = 2; taken.includes(name); n++) name = `${base} ${n}`;
  return name;
}

/** Why a dial failed, as the page says it. */
export const dialFailure = (message: string) => failure(message).text;
