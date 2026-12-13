// The icon art, bundled as text so a compiled wisp carries it.
// @ts-expect-error: a text import, which TypeScript has no declaration for.
import tile from "../../assets/wisp-icon.svg" with { type: "text" };

/** assets/wisp-icon.svg: the orange mark on its dark rounded tile. */
export const ICON_SVG: string = tile;
