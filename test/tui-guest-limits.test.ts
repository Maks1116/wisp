import { expect, test } from "bun:test";
import type { Connection } from "../src/client/connection.ts";
import type { Device } from "../src/protocol.ts";
import { devicesArrived } from "../src/tui/devices.ts";
import { limitsEdit, limitsRequest } from "../src/tui/guest-limits.ts";
import { shot } from "./support/tui.ts";
import { fakeBackend, press, send, sessionState, typeText } from "./support/tui-pickers.ts";

const ANN = "a".repeat(24);

function screen() {
  const state = sessionState(120, 30);
  const { backend } = fakeBackend(state);
  state.local = true;
  const devices: Device[] = [
    {
      id: ANN,
      key: "11".repeat(32),
      name: "ann",
      added: state.now,
      approver: false,
      connected: true,
      reach: "own",
      worker: true,
    },
  ];
  state.devicesView = { top: 0 };
  state.guestLimits = { type: "guest_limits", reserve: { five_hour: 80 }, devices: {} };
  devicesArrived(state, devices, []);
  return { state, backend };
}

test("a value typed is saved alone with the rest of its rule, and an empty one is cleared", () => {
  const list = { reserve: { five_hour: 80 }, general: { pool: { five_hour: 50 }, effort: "high" }, devices: {} };
  expect(limitsEdit(list, undefined, "pool.seven_day", "40%")).toEqual({
    type: "set_guest_limits",
    rule: { pool: { five_hour: 50, seven_day: 40 }, effort: "high" },
  });
  expect(limitsEdit(list, ANN, "allowance.five_hour", "12.5")).toEqual({
    type: "set_guest_limits",
    device: ANN,
    rule: { allowance: { five_hour: 12.5 } },
  });
  expect(limitsEdit(list, undefined, "reserve.seven_day", "90%")).toEqual({
    type: "set_guest_limits",
    reserve: { five_hour: 80, seven_day: 90 },
  });
  expect(limitsEdit(list, ANN, "models", "fake-1, fake-2")).toEqual({
    type: "set_guest_limits",
    device: ANN,
    rule: { models: ["fake-1", "fake-2"] },
  });
  expect(limitsEdit(list, undefined, "effort", "")).toEqual({
    type: "set_guest_limits",
    rule: { pool: { five_hour: 50 } },
  });
  expect(() => limitsEdit(list, undefined, "sessions", "many")).toThrow("many is not a number");
});

test("the devices screen sets the limits for every guest and for one, with key hints", async () => {
  const { state, backend } = screen();
  expect(shot(state).text).toContain("default limits   reserve 5 hours 80%");
  state.devicesView!.selected = `device.${ANN}`;
  expect(shot(state).text).toContain("l - limits");
  await send(state, backend, press("l"));
  let text = shot(state).text;
  expect(text).toContain("Limits for ann");
  expect(text).not.toContain("reserve 5 hours");
  expect(text).not.toContain("pool");
  expect(text).toContain("allowance 5 hours   not set");
  expect(text).toContain("enter - edit   d - clear   escape - back");
  await send(state, backend, press("enter"));
  await typeText(state, backend, "5");
  expect(await send(state, backend, press("enter"))).toEqual([
    {
      kind: "guestLimits",
      request: { type: "set_guest_limits", device: ANN, rule: { allowance: { five_hour: 5 } } },
    },
  ]);
  const asked: unknown[] = [];
  const answer = { type: "guest_limits", devices: { [ANN]: { allowance: { five_hour: 5 } } } };
  const c = {
    request: async (body: { type: string }) => {
      asked.push(body.type);
      return body.type === "list_guest_limits" ? answer : { type: "done" };
    },
  } as unknown as Connection;
  await limitsRequest(state, c, {
    kind: "guestLimits",
    request: { type: "set_guest_limits", device: ANN, rule: { allowance: { five_hour: 5 } } },
  });
  expect(asked).toEqual(["set_guest_limits", "list_guest_limits"]);
  text = shot(state).text;
  expect(text).toContain("allowance 5 hours   5%");
  await send(state, backend, press("escape"));
  expect(shot(state).text).toContain("allowance 5 hours 5%");
});

test("a device of full access is switched to limited at the top of its limits", async () => {
  const { state, backend } = screen();
  const BO = "b".repeat(24);
  const bo: Device = { id: BO, key: "22".repeat(32), name: "bo", added: state.now, approver: true, connected: true };
  devicesArrived(state, [...state.devicesView!.devices!, bo], []);
  state.devicesView!.selected = `device.${BO}`;
  expect(shot(state).text).toContain("l - limits");
  await send(state, backend, press("l"));
  let text = shot(state).text;
  expect(text).toContain("Limits for bo");
  expect(text).toMatch(/limited +off/);
  expect(text).toContain("enter - turn on   escape - back");
  expect(await send(state, backend, press("enter"))).toEqual([
    { kind: "device", request: { type: "set_device", device: BO, limited: true } },
  ]);
  devicesArrived(state, [state.devicesView!.devices![0]!, { ...bo, limited: true }], []);
  text = shot(state).text;
  expect(text).toMatch(/limited +on/);
  expect(text).toContain("enter - turn off");
  await send(state, backend, press("escape"));
  expect(shot(state).text).toMatch(/bo +connected {3}limited/);
});
