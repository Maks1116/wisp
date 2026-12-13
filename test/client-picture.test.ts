import { expect, test } from "bun:test";
import { base64Bytes, byteSize, limitProblem, pastedPath, pictureSize, sniffMime } from "../src/client/picture.ts";
import { Transcript } from "../src/client/transcript.ts";
import { MAX_IMAGE_BYTES, MAX_LINE } from "../src/protocol.ts";
import { shrinkPlan } from "../src/web/shrink.ts";
import { tinyPng } from "./support/fake.ts";

test("a paste that is one picture path, as a file manager or a drop gives it, is found, and anything else is not", () => {
  expect(pastedPath("/home/ada/shot.png")).toBe("/home/ada/shot.png");
  expect(pastedPath("  '/home/ada/My Shots/a b.JPG'\n")).toBe("/home/ada/My Shots/a b.JPG");
  expect(pastedPath('"/tmp/x y.webp"')).toBe("/tmp/x y.webp");
  expect(pastedPath("/home/ada/My\\ Shots/a\\ b.jpeg")).toBe("/home/ada/My Shots/a b.jpeg");
  expect(pastedPath("file:///home/ada/My%20Shots/c.gif")).toBe("/home/ada/My Shots/c.gif");
  expect(pastedPath("~/Pictures/d.png")).toBe("~/Pictures/d.png");
  expect(pastedPath("look at /home/ada/shot.png")).toBeUndefined();
  expect(pastedPath("/home/ada/a.png\n/home/ada/b.png")).toBeUndefined();
  expect(pastedPath("/home/ada/notes.txt")).toBeUndefined();
  expect(pastedPath("shot.png")).toBeUndefined();
});

test("a picture's type and size come from its first bytes, for each kind the core takes", () => {
  expect(sniffMime(tinyPng())).toBe("image/png");
  expect(pictureSize(tinyPng())).toEqual({ width: 2, height: 2 });
  const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x80, 0x07, 0x38, 0x04]);
  expect([sniffMime(gif), pictureSize(gif)]).toEqual(["image/gif", { width: 1920, height: 1080 }]);
  const jpeg = new Uint8Array([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x04, 0x38, 0x07, 0x80, 0x03, 0, 0, 0,
    0,
  ]);
  expect([sniffMime(jpeg), pictureSize(jpeg)]).toEqual(["image/jpeg", { width: 1920, height: 1080 }]);
  const webp = new Uint8Array(30);
  webp.set([0x52, 0x49, 0x46, 0x46], 0);
  webp.set([0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58], 8);
  webp.set([0x7f, 0x07, 0x00, 0x37, 0x04, 0x00], 24);
  expect([sniffMime(webp), pictureSize(webp)]).toEqual(["image/webp", { width: 1920, height: 1080 }]);
  expect(sniffMime(new TextEncoder().encode("hello"))).toBeUndefined();
});

test("limits are checked before sending: a picture over the limit, too many, and a line too long, which names the picture to drop", () => {
  expect(limitProblem("hi", [{ name: "image 1", bytes: 400_000 }])).toBeUndefined();
  expect(limitProblem("hi", [{ name: "image 1" }])).toBeUndefined();
  expect(limitProblem("hi", [{ name: "image 1", bytes: MAX_IMAGE_BYTES + 1 }])).toBe(
    "image 1 is 2.5 MB, over the 2.5 MB a picture may be",
  );
  expect(
    limitProblem(
      "",
      Array.from({ length: 9 }, (_, i) => ({ name: `image ${i + 1}`, bytes: 10 })),
    ),
  ).toBe("at most 8 pictures go with one prompt, this has 9");
  expect(
    limitProblem("hi", [
      { name: "image 1", bytes: 2_000_000 },
      { name: "image 2", bytes: 1_500_000 },
    ]),
  ).toBe("the prompt with its pictures is 4.5 MB, over the 4.0 MB one message may be: drop image 1");
  expect(limitProblem("hi", [{ name: "image 1", bytes: MAX_IMAGE_BYTES }])).toBeUndefined();
  expect(base64Bytes(MAX_IMAGE_BYTES)).toBeLessThan(MAX_LINE - 100_000);
  expect(byteSize(421_888)).toBe("412 KB");
});

test("the page keeps small pictures as they are and shrinks the rest to a long edge of 1568 as JPEG, never re-encoding a GIF", () => {
  expect(shrinkPlan("image/png", 500_000, 2560, 1440)).toEqual({ keep: true });
  expect(shrinkPlan("image/jpeg", 500_000, 1200, 900)).toEqual({ keep: true });
  expect(shrinkPlan("image/jpeg", 500_000, 4032, 3024)).toEqual({
    keep: false,
    width: 1568,
    height: 1176,
    mime: "image/jpeg",
    quality: 0.85,
  });
  expect(shrinkPlan("image/jpeg", 5_000_000, 3024, 4032)).toEqual({
    keep: false,
    width: 1176,
    height: 1568,
    mime: "image/jpeg",
    quality: 0.85,
  });
  expect(shrinkPlan("image/png", 6_000_000, 3000, 2000)).toEqual({
    keep: false,
    width: 1568,
    height: 1045,
    mime: "image/jpeg",
    quality: 0.85,
  });
  expect(shrinkPlan("image/heic", 2_000_000, 4032, 3024)).toMatchObject({ keep: false, width: 1568 });
  expect(shrinkPlan("image/png", 4_000_000, 1000, 800)).toEqual({
    keep: false,
    width: 1000,
    height: 800,
    mime: "image/jpeg",
    quality: 0.85,
  });
  expect(shrinkPlan("image/gif", 2_000_000, 800, 600)).toEqual({ keep: true });
  expect(shrinkPlan("image/gif", 4_000_000, 800, 600)).toEqual({
    refuse: "the GIF is 3.8 MB, over the 2.5 MB limit, and a GIF is not shrunk",
  });
});

test("the reducer keeps a prompt's pictures on its turn and on a queued prompt", () => {
  const t = new Transcript();
  const image = { path: "/data/blobs/s1/a.png", mime: "image/png", width: 2, height: 2 };
  const by = { kind: "user" as const, name: "ada" };
  t.apply({
    type: "event",
    session: "s1",
    event: { seq: 0, at: 0, by, type: "agent_added", agent: "a1", backend: "claude" },
  });
  t.apply({
    type: "event",
    session: "s1",
    event: { seq: 1, at: 0, by, type: "prompt", agent: "a1", text: "", images: [image] },
  });
  t.apply({
    type: "event",
    session: "s1",
    event: {
      seq: 2,
      at: 0,
      by,
      type: "prompt_queued",
      agent: "a1",
      queued: "q1",
      text: "next",
      images: [image, image],
    },
  });
  expect(t.turns[0]!.images).toEqual([image]);
  expect(t.agents.a1!.queue[0]!.images).toHaveLength(2);
});
