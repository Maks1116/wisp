import { afterEach, expect, setSystemTime, test } from "bun:test";
import { addressKey, Gate } from "../src/wire/gate.ts";
import { Refusals } from "../src/wire/text.ts";

afterEach(() => void setSystemTime());

test("an IPv6 address counts by its /64, an IPv4 one (mapped or not) as itself", () => {
  expect(addressKey("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
  expect(addressKey("2001:0db8:0001:0002:ffff:ffff:ffff:ffff")).toBe("2001:db8:1:2::/64");
  expect(addressKey("[2001:db8:1:2::9]")).toBe("2001:db8:1:2::/64");
  expect(addressKey("2001:db8:1:3::1")).not.toBe(addressKey("2001:db8:1:2::1"));
  expect(addressKey("::1")).toBe("0:0:0:0::/64");
  expect(addressKey("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
  expect(addressKey("::ffff:192.0.2.7")).toBe("192.0.2.7");
  expect(addressKey("192.0.2.7")).toBe("192.0.2.7");
  expect(addressKey("relay:2001:db8:1:2::5")).toBe("relay:2001:db8:1:2::/64");
  expect(addressKey("relay:unknown")).toBe("relay:unknown");
});

test("the gate caps new connections a minute per network and in all, and open ones per network", () => {
  setSystemTime(new Date("2026-12-12T10:00:00Z"));
  const gate = new Gate({ perAddressPerMinute: 3, perMinute: 5, perAddress: 2 });
  for (const a of ["2001:db8::1", "2001:db8::2", "2001:db8::3"]) expect(gate.admit(a)).toBe(true);
  expect(gate.admit("2001:db8::4")).toBe(false);
  expect(gate.admit("192.0.2.1")).toBe(true);
  expect(gate.admit("192.0.2.2")).toBe(true);
  expect(gate.admit("192.0.2.3")).toBe(false);
  setSystemTime(new Date("2026-12-12T10:01:01Z"));
  expect(gate.admit("2001:db8::5")).toBe(true);
  // Only the last minute is kept: the old entries and their networks are gone.
  expect((gate as unknown as { byKey: Map<string, number> }).byKey.size).toBe(1);
  gate.opened("192.0.2.9");
  gate.opened("192.0.2.9");
  expect(gate.admit("192.0.2.9")).toBe(false);
  gate.closed("192.0.2.9");
  expect(gate.admit("192.0.2.9")).toBe(true);
});

test("the log limiter counts a /64 as one source", () => {
  const lines: string[] = [];
  const refusals = new Refusals((l) => lines.push(l), 2);
  for (let i = 1; i <= 4; i++) refusals.log(`2001:db8::${i}`, `line ${i}`);
  expect(lines).toEqual([
    "line 1",
    "line 2",
    "remote: more refusals from 2001:db8:0:0::/64 this minute are not logged",
  ]);
});
