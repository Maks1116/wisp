---
anchors: [src/web/attach.ts#startAttach, src/web/shrink.ts#shrinkPlan]
date: 2026-12-12
---
# The page attaches pictures from the picker, a paste or a drop, shrunk before sending

The Picture button opens a file input (`accept="image/*"`, multiple), which a phone offers as
camera or gallery. A paste into the prompt with image files and a drop on the page do the same.
`shrinkPlan` keeps a picture under the limit that is a PNG or GIF, or a JPEG or WebP whose long
edge is at most 1568. Everything else is drawn on a canvas at a long edge of 1568, the camera's
orientation applied, and encoded as JPEG at 0.85, then 0.7 once if still too large. A GIF over
the limit is refused. Thumbnails sit above the composer with a remove button, in the order they came.
**Why:** a phone photo is several times the limit. **Rules out:** sending originals.
