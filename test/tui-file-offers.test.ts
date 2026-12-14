import { expect, test } from "bun:test";
import { offerArrived, progressArrived } from "../src/tui/file-offers.ts";
import { handle } from "../src/tui/input.ts";
import { openPanel } from "../src/tui/panel.ts";
import type { Effect } from "../src/tui/state.ts";
import { shot } from "./support/tui.ts";
import { press, sessionState } from "./support/tui-pickers.ts";

const offer = (transfer: string, ms = 60_000) => ({
  type: "file_offer" as const,
  transfer,
  from: "nook",
  name: "build.zip",
  bytes: 4_200_000,
  files: 1,
  expiresAt: Date.now() + ms,
});

test("a file offered here takes the prompt box until y or n answers it, and nothing typed meanwhile goes in", async () => {
  const state = sessionState();
  const answers: boolean[] = [];
  offerArrived(
    state,
    offer("t1"),
    (a) => answers.push(a),
    () => {},
  );
  offerArrived(
    state,
    offer("t2"),
    (a) => answers.push(a),
    () => {},
  );
  const s = shot(state);
  expect(s.text).toContain("nook sends build.zip   4.2 MB   y - accept   n - refuse");
  expect(handle(state, press("y"))).toEqual([]);
  expect(answers).toEqual([true]);
  handle(state, press("x"));
  expect(state.editor.text).toBe("");
  handle(state, press("n"));
  expect(answers).toEqual([true, false]);
  expect(state.fileOffers).toEqual([]);
  expect(shot(state).text).not.toContain("sends build.zip");
  offerArrived(
    state,
    offer("t3", 20),
    (a) => answers.push(a),
    () => {},
  );
  await Bun.sleep(40);
  expect(answers).toEqual([true, false, false]);
});

test("progress shows in the bar, and what arrived here is listed by /files, enter copying its path", () => {
  const state = sessionState();
  state.machine = "lab";
  const p = { transfer: "t", from: "nook", to: "lab", name: "out.bin", bytes: 2_000_000, sent: 500_000 };
  progressArrived(state, { ...p, state: "sending" }, true);
  expect(state.notice?.text).toBe("nook sends out.bin to lab   25%");
  progressArrived(state, { ...p, state: "done", sent: 2_000_000, text: "~/wisp-inbox/nook/out.bin" }, true);
  expect(state.notice?.text).toBe("nook sent out.bin   2.0 MB");
  expect(state.notice?.detail).toBe("/files - list");
  progressArrived(state, { ...p, from: "lab", to: "box", state: "failed", text: "box refused out.bin." }, false);
  expect(state.notice?.text).toBe("out.bin did not reach box: box refused out.bin.");
  const effects: Effect[] = [];
  openPanel(state, "arrivals", effects);
  expect(state.panel?.rows).toEqual([
    { id: "0", label: "out.bin", description: "from nook   2.0 MB", detail: "~/wisp-inbox/nook/out.bin" },
  ]);
  expect(handle(state, press("enter"))).toContainEqual({ kind: "copy", text: "~/wisp-inbox/nook/out.bin" });
});
