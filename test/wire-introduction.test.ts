import { expect, test } from "bun:test";
import { checkIntroduction } from "../src/wire/introduction.ts";

const core = (name: string, key: string, extra: Record<string, unknown> = {}) => ({ name, key, ...extra });
const problem = (cores: unknown) => {
  const r = checkIntroduction(cores);
  return "problem" in r ? r.problem : undefined;
};

test("one introduction names each core once, by name and by key", () => {
  expect(problem([core("Desk", "ab".repeat(32)), core("desk ", "cd".repeat(32))])).toContain("own name");
  expect(problem([core("Desk", "ab".repeat(32)), core("Laptop", "ab".repeat(32))])).toContain("own key");
  expect(problem([core("Desk", "ab".repeat(32)), core("Laptop", "cd".repeat(32))])).toBeUndefined();
});

test("addresses and the relay are printable, short, and carried as parsed", () => {
  const key = "ab".repeat(32);
  expect(
    checkIntroduction([core("Desk", key, { relay: "wss://Relay.Example.org", addresses: ["ws://HOST:7420"] })]),
  ).toEqual({
    cores: [{ name: "Desk", key, relay: "wss://relay.example.org/", addresses: ["ws://host:7420/"] }],
  });
  expect(problem([core("Desk", key, { relay: "wss://relay.exa\tmple.org" })])).toContain("relay");
  expect(problem([core("Desk", key, { relay: `wss://${"r".repeat(250)}.org` })])).toContain("relay");
  expect(problem([core("Desk", key, { addresses: ["ws://ho\nst:1/"] })])).toContain("addresses");
  expect(problem([core("Desk", key, { extra: "dropped" })])).toBeUndefined();
  expect(checkIntroduction([core("Desk", key, { extra: "dropped" })])).toEqual({ cores: [{ name: "Desk", key }] });
});
