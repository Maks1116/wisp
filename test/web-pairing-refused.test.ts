import { afterEach, expect, test } from "bun:test";
import { IMPOSTOR, STRANGE } from "../src/client/channel.ts";
import type { Link } from "../src/web/link.ts";
import { type Deps, startPairing } from "../src/web/pairing.ts";
import { dialFailure } from "../src/web/place.ts";
import { initialState } from "../src/web/state.ts";
import { memoryStore } from "../src/web/store.ts";
import { generateKeyPair } from "../src/wire/noise.ts";
import { answerer } from "./support/answerer.ts";

const stops: (() => unknown)[] = [];
afterEach(() => {
  for (const s of stops.splice(0)) s();
});

function deps(page: Deps["page"]): Deps {
  const state = initialState("http://page", []);
  return { state, link: {} as Link, store: memoryStore(), keyPair: generateKeyPair(), page, changed: () => {} };
}

test("on a relay's page, the key typed is pinned: whatever else answers there is refused before any question", async () => {
  const a = answerer([]);
  stops.push(a.stop);
  const d = deps({ protocol: "http:", host: a.address, local: false });
  d.state.pairing.address = "ab".repeat(32);
  await startPairing(d, "code");
  const p = d.state.pairing;
  expect(p.busy).toBe(false);
  expect(p.confirm).toBeUndefined();
  expect(p.error).toBe(IMPOSTOR);
  expect(await d.store.get("cores")).toBeUndefined();
});

test("a line that is not a core's while pairing ends the pairing with a plain refusal, nothing kept", async () => {
  for (const said of ["<html>", '{"no":"type"}']) {
    const a = answerer([said]);
    stops.push(a.stop);
    const d = deps({ protocol: "http:", host: "127.0.0.1:1", local: true });
    d.state.pairing.address = a.address;
    await startPairing(d, "code");
    expect(d.state.pairing).toMatchObject({
      busy: false,
      error: dialFailure(STRANGE),
      code: undefined,
      confirm: undefined,
    });
    expect(await d.store.get("cores")).toBeUndefined();
  }
});
