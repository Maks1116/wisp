import { expect, test } from "bun:test";
import { imageSize } from "../src/core/image.ts";
import { tinyPng } from "./support/fake.ts";

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)));
const le16 = (n: number) => [n & 0xff, n >> 8];
const be16 = (n: number) => [n >> 8, n & 0xff];
const le24 = (n: number) => [n & 0xff, (n >> 8) & 0xff, n >> 16];

const gif = bytes("GIF89a", le16(300), le16(20), [0, 0, 0], ";");
const jpeg = bytes(
  [0xff, 0xd8],
  [0xff, 0xe0],
  be16(16),
  "JFIF",
  [0, 1, 1, 0, 0, 1, 0, 1, 0, 0],
  [0xff, 0xc4],
  be16(5),
  [0, 0, 0],
  [0xff, 0xff, 0xc2],
  be16(11),
  [8],
  be16(480),
  be16(640),
  [1, 1, 0x11, 0],
  [0xff, 0xd9],
);
const riff = (chunk: string, body: number[]) =>
  bytes("RIFF", [0, 0, 0, 0], "WEBP", chunk, [body.length, 0, 0, 0], body);
const webpLossy = riff("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(1920), ...le16(1080), 0, 0]);
const lossless = (w: number, h: number) => {
  const bits = (w - 1) | ((h - 1) << 14);
  return [0x2f, bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >>> 24) & 0xff];
};
const webpLossless = riff("VP8L", lossless(5, 7));
const webpExtended = riff("VP8X", [0x10, 0, 0, 0, ...le24(4095), ...le24(2999)]);

test("sizes come from each format's header", () => {
  expect(imageSize(tinyPng())).toEqual({ width: 2, height: 2 });
  expect(imageSize(gif)).toEqual({ width: 300, height: 20 });
  expect(imageSize(jpeg)).toEqual({ width: 640, height: 480 });
  expect(imageSize(webpLossy)).toEqual({ width: 1920, height: 1080 });
  expect(imageSize(webpLossless)).toEqual({ width: 5, height: 7 });
  expect(imageSize(webpExtended)).toEqual({ width: 4096, height: 3000 });
});

test("unknown or damaged files have no size", () => {
  expect(imageSize(bytes("%PDF-1.7 not an image at all"))).toBeUndefined();
  expect(imageSize(tinyPng().subarray(0, 20))).toBeUndefined();
  expect(imageSize(jpeg.subarray(0, 24))).toBeUndefined();
  expect(imageSize(bytes([0xff, 0xd8], [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]))).toBeUndefined();
  expect(imageSize(riff("VP8 ", [0, 0, 0, 1, 2, 3, 0, 0, 0, 0]))).toBeUndefined();
  expect(imageSize(new Uint8Array())).toBeUndefined();
});
