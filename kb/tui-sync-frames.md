---
anchors: [src/tui/paint.ts#paint]
date: 2026-12-10
---
# Each frame is one synchronized update, and wide graphemes re-place the cursor

Every frame is wrapped in `CSI ? 2026 h` … `CSI ? 2026 l`, so the terminal shows it whole, with
the cursor hidden while drawing. After a wide or multi-code-point grapheme (emoji sequences,
combining marks, image placeholders) the next cell gets an explicit cursor move.
**Why:** a terminal may measure such a grapheme differently from `Bun.stringWidth`. Moving
explicitly keeps one disagreement from shifting the rest of the row. Autowrap is off (`?7l`)
so writing the last column never scrolls. Short gaps are written as spaces, long ones skipped.
