// Shared by the core and both clients: what an introduction of other cores may hold. Browser-safe.
import type { IntroducedCore } from "../protocol.ts";
import { relayUrlProblem } from "./relay.ts";
import { printable } from "./text.ts";

export const MAX_INTRODUCED = 8;
export const MAX_INTRODUCED_ADDRESSES = 4;
export const MAX_INTRODUCED_NAME = 40;
const MAX_URL_BYTES = 255;

/**
 * The cores of an introduction, checked field by field, with addresses and relay in the parsed
 * form a URL gives (parsing drops control characters a raw string keeps). Unknown fields are
 * dropped. `problem` says what is wrong, in words for a person.
 */
export function checkIntroduction(cores: unknown): { cores: IntroducedCore[] } | { problem: string } {
  try {
    return { cores: check(cores) };
  } catch (error) {
    return { problem: (error as Error).message };
  }
}

function check(cores: unknown): IntroducedCore[] {
  const bad = (why: string) => new Error(why);
  if (!Array.isArray(cores) || cores.length === 0) throw bad("cores should list at least one core");
  if (cores.length > MAX_INTRODUCED) throw bad(`at most ${MAX_INTRODUCED} cores at once`);
  const out = cores.map((c: Partial<Record<keyof IntroducedCore, unknown>> | null) => {
    if (typeof c !== "object" || c === null) throw bad("each core is an object");
    const { name, key, addresses, relay } = c;
    if (typeof name !== "string" || !name.trim() || [...name].length > MAX_INTRODUCED_NAME || printable(name, 1000) !== name)
      throw bad(`a core's name is 1 to ${MAX_INTRODUCED_NAME} printable characters`);
    if (typeof key !== "string" || !/^[0-9a-f]{64}$/.test(key)) throw bad("a core's key is 64 lowercase hex characters");
    const core: IntroducedCore = { name, key };
    if (addresses !== undefined) {
      const parsed = Array.isArray(addresses) && addresses.length <= MAX_INTRODUCED_ADDRESSES ? addresses.map(address) : undefined;
      if (!parsed || parsed.some((a) => a === undefined))
        throw bad(`a core's addresses are at most ${MAX_INTRODUCED_ADDRESSES} ws:// or wss:// addresses, as a ticket gives`);
      core.addresses = parsed as string[];
    }
    if (relay !== undefined) {
      const parsed = printableUrl(relay);
      if (!parsed || relayUrlProblem(relay)) throw bad("a core's relay is a wss:// address with only a host");
      core.relay = `${parsed.origin}${parsed.pathname}`;
    }
    return core;
  });
  const names = new Set(out.map((c) => c.name.trim().toLowerCase()));
  if (names.size !== out.length) throw bad("each core in an introduction needs its own name");
  if (new Set(out.map((c) => c.key)).size !== out.length) throw bad("each core in an introduction needs its own key");
  return out;
}

/** An address as a ticket carries one, parsed: ws:// or wss://, nothing hidden in it. */
function address(a: unknown): string | undefined {
  const url = printableUrl(a);
  return url && (url.protocol === "ws:" || url.protocol === "wss:") && !url.username && !url.password && !url.hash ? url.href : undefined;
}

/** A URL from printable text of at most 255 bytes, or undefined. */
function printableUrl(text: unknown): URL | undefined {
  if (typeof text !== "string" || new TextEncoder().encode(text).length > MAX_URL_BYTES || printable(text, 1000) !== text) return undefined;
  try {
    return new URL(text);
  } catch {
    return undefined;
  }
}
