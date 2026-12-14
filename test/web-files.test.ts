import { expect, test } from "bun:test";
import type { FileProgress } from "../src/protocol.ts";
import {
  offerArrived,
  offerGone,
  offerText,
  openOffers,
  progressArrived,
  progressText,
  sendingNow,
  sizeText,
} from "../src/web/files.ts";
import { applyUpdate, initialState } from "../src/web/state.ts";

const progress = (over: Partial<FileProgress>): FileProgress => ({
  transfer: "t1",
  from: "studio",
  to: "box",
  name: "build.zip",
  bytes: 4_200_000,
  sent: 0,
  state: "waiting",
  ...over,
});

test("each transfer keeps its latest word, newest first, and the bar shows those on their way", () => {
  const state = initialState("http://x");
  progressArrived(state, progress({}));
  progressArrived(state, progress({ transfer: "t2", name: "notes.md", bytes: 900 }));
  progressArrived(state, progress({ state: "sending", sent: 1_764_000 }));
  expect(state.transfers.map((t) => t.transfer)).toEqual(["t1", "t2"]);
  expect(sendingNow(state).map(progressText)).toEqual(["build.zip 42%", "notes.md waiting"]);
  progressArrived(state, progress({ state: "done", sent: 4_200_000, text: "/home/mara/wisp-inbox/studio/build.zip" }));
  expect(sendingNow(state).map((t) => t.transfer)).toEqual(["t2"]);
  expect(sizeText(4_200_000)).toBe("4.2 MB");
});

test("an offer shows until it is answered, ends, or runs out of time", () => {
  const state = initialState("http://x");
  state.now = 1000;
  const offer = { type: "file_offer", transfer: "t1", from: "box", name: "logs", bytes: 2_500, files: 3 } as const;
  offerArrived(state, "studio", { ...offer, expiresAt: 5000 });
  offerArrived(state, "studio", { ...offer, transfer: "t2", files: 1, expiresAt: 500 });
  expect(openOffers(state).map(offerText)).toEqual(["box sends logs   3 files, 2.5 kB"]);
  offerGone(state, "t1");
  expect(openOffers(state)).toEqual([]);
});

test("a file that arrived is a line in the session open on the computer it came to", () => {
  const state = initialState("http://x");
  state.core = "studio";
  applyUpdate(state, {
    type: "event",
    session: "s1",
    event: {
      type: "file_received",
      seq: 1,
      at: 0,
      from: "box",
      name: "logs",
      path: "/home/mara/wisp-inbox/box/logs",
      bytes: 2_500,
    },
  } as never);
  expect(state.views.get("s1")!.marks).toEqual([
    { turn: -1, at: 0, kind: "file", from: "box", name: "logs", path: "/home/mara/wisp-inbox/box/logs", bytes: 2_500 },
  ]);
});
