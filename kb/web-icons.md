---
anchors: [src/client/raster.ts#rasterize, src/client/png.ts#pngOf, src/web/build.ts#iconPng, src/web/build.ts#markSvg]
date: 2026-12-13
---
# The page's icons are drawn from assets/wisp-icon.svg at build time

The build copies `assets/wisp-icon.svg` as the tab icon and renders PNGs of 180 (apple touch),
192 and 512, plus a 512 maskable one without the rounded corners. `rasterize` reads only what
wisp's own art uses (rect with rx, circle, M L Z paths, translate and scale groups), with exact
coverage across and four samples down. The header shows `mark.svg`, the bare mark in the accent,
as an image from the page itself, so the CSP's `img-src 'self'` holds. PNG and SVG types are
served as before, by `wisp web` and by the relay.
**Why:** one piece of art for every icon, with no image library.
**Rules out:** art with curves, strokes or gradients without growing the rasterizer.
