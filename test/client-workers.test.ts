import { expect, test } from "bun:test";
import { folderProblem, osName, whereRuns } from "../src/client/workers.ts";
import { slotOf } from "../src/web/cores.ts";
import { initialState } from "../src/web/state.ts";
import { pickedFolder, pickWhere, whereTo, workerPushed } from "../src/web/where-to.ts";

const WIN = { name: "anns-laptop", os: "win32", root: "C:\\Users\\ann\\project", device: "d1" };
const PI = { name: "pi", os: "linux", root: "/srv/work", device: "d2" };

test("a worker session's folder must be inside the worker's root, by the worker's own path rules", () => {
  expect(folderProblem(WIN, "C:\\Users\\ann\\project")).toBeUndefined();
  expect(folderProblem(WIN, "c:/users/ANN/project/app")).toBeUndefined();
  expect(folderProblem(WIN, "C:\\Users\\ann\\projectile")).toContain("must be inside");
  expect(folderProblem(WIN, "D:\\Users\\ann\\project")).toContain("written as Windows writes paths");
  expect(folderProblem(WIN, "project\\app")).toContain("must be inside");
  expect(folderProblem(PI, "/srv/work/app")).toBeUndefined();
  expect(folderProblem(PI, "/srv/Work/app")).toContain("must be inside");
  expect(folderProblem(PI, "/srv/work/../etc")).toContain("must be inside");
  expect(folderProblem(PI, "C:\\srv\\work")).toContain("must be inside");
  expect([osName("win32"), osName("darwin"), osName("freebsd")]).toEqual(["Windows", "macOS", "freebsd"]);
  expect(whereRuns("pi", "linux")).toBe("pi  Linux");
});

test("the web page sends a worker only when the core lists it and the folder is inside its root", () => {
  const state = initialState("https://example.test/", [{ name: "bob" } as never]);
  slotOf(state, "bob").workers = [WIN];
  expect(whereTo(state, "bob", "", "/home/x")).toEqual({});
  expect(whereTo(state, "bob", "anns-laptop", "C:\\Users\\ann\\project\\app")).toEqual({ worker: "anns-laptop" });
  expect(whereTo(state, "bob", "anns-laptop", "/home/x")).toHaveProperty("problem");
  expect(whereTo(state, "bob", "pi", "/srv/work")).toEqual({
    problem: "pi is away now: pick a folder on a computer that is here",
  });
});

test("on the web a computer joining is a short notice, a folder picked in the list fills the form, and leaving says away", () => {
  const state = initialState("https://example.test/", [{ name: "bob" } as never]);
  state.core = "bob";
  workerPushed(state, { type: "worker_joined", name: "pi", os: "linux", root: "/srv/work", device: "d2", first: true });
  expect(state.notice).toMatchObject({ text: "pi joined, with /srv/work" });
  pickWhere(state, "bob", "pi", "/srv/work");
  expect(pickedFolder(state)).toEqual({ worker: "pi", cwd: "/srv/work", on: "pi" });
  expect(whereTo(state, "bob", "pi", "/srv/work")).toEqual({ worker: "pi" });
  workerPushed(state, {
    type: "worker_joined",
    name: "pi",
    os: "linux",
    root: "/srv/work",
    device: "d2",
    first: false,
  });
  expect(state.notice).toMatchObject({ text: "pi is back" });
  workerPushed(state, { type: "worker_left", name: "pi", device: "d2" });
  expect(state.workers).toEqual([]);
  expect(state.notice).toMatchObject({ text: "pi is away" });
  workerPushed(state, { type: "worker_replaced", message: "replaced" });
  expect(state.notice).toMatchObject({ text: "replaced", level: "warn" });
});
