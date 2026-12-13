---
anchors: [biome.json, package.json]
date: 2026-12-13
---
# Biome formats and lints the code with four rules turned off

`bun run check` runs `biome check .`: formatting at 120 columns, the recommended lint set, and
sorted imports. Markdown is not formatted, since Biome would rewrite kb frontmatter.
- `noNonNullAssertion` is off: `noUncheckedIndexedAccess` makes `!` the plain way to say an
  index is known to exist.
- `noControlCharactersInRegex` is off: the terminal code matches escape and control bytes.
- `noExplicitAny` is off in `test/`: tests reach into shapes they build on purpose.
- `noSvgWithoutTitle` is off in `assets/`: the tray and web build parse those files.
**Why Biome:** one dev dependency for both jobs. **Rules out:** ESLint with Prettier.
