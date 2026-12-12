---
anchors: [src/tui/markdown.ts#preformatted, src/core/claude.ts#claudeDriver]
date: 2026-12-12
---
# What a slash command prints is not markdown

Claude Code answers some slash commands itself, such as `/agents`, under the model name
`<synthetic>`. That text is laid out with line breaks and indents, and a markdown renderer
joins its lines into one paragraph. The driver marks such a message `plain`, and both
clients then keep every line break and indent, wrapping only lines that are too wide.
