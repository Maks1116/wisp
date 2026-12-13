import { expect, test } from "bun:test";
import { imageSender } from "../src/tui/kitty.ts";
import { resumeBytes, suspendBytes } from "../src/tui/term.ts";

const E = "\x1b[";

test("suspending pops the keyboard flags, deletes images, then turns off mouse, paste and the alternate screen with the cursor shown", () => {
  expect(suspendBytes(true, "<images>")).toBe(
    `${E}<u<images>${E}?1006l${E}?1000l${E}?2004l${E}?7h${E}0m${E}?25h${E}?1049l`,
  );
  expect(suspendBytes(false, "")).toBe(`${E}?1006l${E}?1000l${E}?2004l${E}?7h${E}0m${E}?25h${E}?1049l`);
});

test("resuming turns every mode back on, hides the cursor and pushes the keyboard flags again, with no queries", () => {
  expect(resumeBytes(true)).toBe(`${E}?1049h${E}?25l${E}?7l${E}?2004h${E}?1000h${E}?1006h${E}>1u`);
  expect(resumeBytes(false)).toBe(`${E}?1049h${E}?25l${E}?7l${E}?2004h${E}?1000h${E}?1006h`);
});

test("images deleted on suspend are sent again on the next frame", () => {
  const images = imageSender(true);
  const box = { id: 7, path: "/tmp/a.png", cols: 4, rows: 2 };
  expect(images.send([box])).not.toBe("");
  expect(images.send([box])).toBe("");
  expect(images.removeAll()).not.toBe("");
  expect(images.send([box])).not.toBe("");
});
