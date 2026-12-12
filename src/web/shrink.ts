// What the page does with a picture before sending it. No DOM here, so it can be tested.
import { LONG_EDGE, byteSize } from "../client/picture.ts";
import { MAX_IMAGE_BYTES } from "../protocol.ts";

export type ShrinkPlan = { keep: true } | { keep: false; width: number; height: number; mime: "image/jpeg"; quality: number } | { refuse: string };

/** JPEG quality for a shrunk picture, and the lower one tried once when that is still too large. */
export const QUALITY = 0.85;
export const SECOND_QUALITY = 0.7;

/**
 * Keep a picture that is already under the limit and no larger than the long edge, and a PNG or a
 * GIF under the limit at any size. Never re-encode a GIF: refuse one that is too large. Anything
 * else is drawn at a long edge of at most 1568 and encoded as JPEG.
 */
export function shrinkPlan(mime: string, bytes: number, width: number, height: number): ShrinkPlan {
  const fits = bytes <= MAX_IMAGE_BYTES;
  if (mime === "image/gif") return fits ? { keep: true } : { refuse: `the GIF is ${byteSize(bytes)}, over the ${byteSize(MAX_IMAGE_BYTES)} limit, and a GIF is not shrunk` };
  const long = Math.max(width, height);
  if (fits && (mime === "image/png" || ((mime === "image/jpeg" || mime === "image/webp") && long <= LONG_EDGE))) return { keep: true };
  const scale = long > LONG_EDGE ? LONG_EDGE / long : 1;
  return { keep: false, width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), mime: "image/jpeg", quality: QUALITY };
}
