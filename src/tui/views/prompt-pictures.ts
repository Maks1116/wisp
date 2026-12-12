import type { Turn } from "../../client/transcript.ts";
import { fit } from "../kitty.ts";
import { truncate } from "../text.ts";
import type { Ctx, Row } from "./transcript.ts";

/**
 * A prompt's pictures under its text: small thumbnails where the terminal draws graphics and the
 * picture is known, else one line with its size. `[layout] promptImageRows` and `promptImageCols` cap each.
 */
export function promptPictures(turn: Turn, ctx: Ctx, width: number): Row[] {
  const { glyphs, layout } = ctx.settings;
  const rows: Row[] = [];
  for (const image of turn.images ?? []) {
    const menu = { kind: "image" as const, path: image.path };
    const box = fit(image, ctx.graphics, Math.min(width - 2, layout.promptImageCols), layout.promptImageRows);
    if (box) for (let row = 0; row < box.rows; row++) rows.push({ line: [{ text: "  " }], image: { ...box, row }, menu });
    else {
      const size = image.width && image.height ? `  ${image.width}${glyphs.times}${image.height}` : "";
      rows.push({ line: [{ text: "  " }, { text: truncate(`image${size}`, width - 2, glyphs.ellipsis), style: { fg: "textMute" } }], menu });
    }
  }
  return rows;
}
