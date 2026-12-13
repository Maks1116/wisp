import { expect, test } from "bun:test";
import { codeAddress, coreNameFor, dialable, dialFailure, ticketFromHash } from "../src/web/place.ts";
import { deviceKeyPair, dropCore, keepCore, storedCores } from "../src/web/identity.ts";
import { memoryStore } from "../src/web/store.ts";

const KEY = "ab".repeat(32);
const relay = { protocol: "https:", host: "relay.example:8443", local: false };
const page = { protocol: "https:", host: "relay.example", local: false };
const local = { protocol: "http:", host: "127.0.0.1:7430", local: true };
const addresses = ["ws://192.168.1.20:7420/", `wss://relay.example/c/${KEY}`];

test("from a relay only that relay's own address is dialled. From this machine every ws address is", () => {
  expect(dialable(addresses, page)).toEqual({ urls: [`wss://relay.example/c/${KEY}`] });
  expect(dialable(addresses, local)).toEqual({ urls: addresses });
  expect(dialable(addresses, relay).refusal).toBe(
    "This computer is reached through relay.example, but this page was loaded from relay.example:8443 and may only connect there. Open the page from relay.example instead.",
  );
  expect(dialable(["ws://10.0.0.2:7420/"], page).refusal).toBe(
    "This computer has no relay, so a page loaded from relay.example cannot reach it. Set [remote] relay on the computer that runs Claude, or use the terminal client.",
  );
});

test("a ticket comes from the fragment, never from anything else in the link", () => {
  expect(ticketFromHash("#wisp1:abc")).toBe("wisp1:abc");
  expect(ticketFromHash("#ticket=wisp1%3Aabc")).toBe("wisp1:abc");
  expect(ticketFromHash("#sessions")).toBeUndefined();
  expect(ticketFromHash("#%E0%A4%A")).toBeUndefined();
});

test("pairing by code: the core's key through a relay, an address on this machine", () => {
  expect(codeAddress(KEY.toUpperCase(), page)).toEqual({ url: `wss://relay.example/c/${KEY}`, key: KEY });
  expect(codeAddress("192.168.1.20:7420", page).refusal).toContain("give the computer's key");
  expect(codeAddress("192.168.1.20:7420", local)).toEqual({ url: "ws://192.168.1.20:7420/" });
  expect(codeAddress(KEY, local).refusal).toContain("give the address of the computer that runs Claude");
});

test("names, and what a failed dial says", () => {
  expect(coreNameFor(["ws://192.168.1.20:7420/", `wss://relay.example/c/${KEY}`], [])).toBe("192.168.1.20");
  expect(coreNameFor([`wss://relay.example/c/${KEY}`], ["computer ababab"])).toBe("computer ababab 2");
  expect(dialFailure("the core is not connected")).toBe("it is offline or not connected to this relay");
});

test("the device key is made once and kept. A core is replaced by name or key only by a pairing, and a short key that matches another core's is refused", async () => {
  const store = memoryStore();
  const a = await deviceKeyPair(store);
  expect((await deviceKeyPair(store)).publicKey).toEqual(a.publicKey);
  const core = { name: "home", key: KEY, addresses, added: 1 };
  await keepCore(store, core);
  await expect(keepCore(store, { ...core, name: "home 2" })).rejects.toThrow("this core is kept already, as home");
  await expect(keepCore(store, { ...core, key: "cd".repeat(32) })).rejects.toThrow("home is kept already with another key");
  await expect(keepCore(store, { ...core, name: "twin", key: KEY.slice(0, 8) + "0".repeat(56) }, true)).rejects.toThrow(`twin's key starts as home's does (${KEY.slice(0, 8)})`);
  expect((await storedCores(store)).map((c) => c.name)).toEqual(["home"]);
  await keepCore(store, { ...core, name: "home 2" }, true);
  expect((await storedCores(store)).map((c) => c.name)).toEqual(["home 2"]);
  expect(await dropCore(store, "home 2")).toEqual([]);
});
