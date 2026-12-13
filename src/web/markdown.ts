import type { Span } from "../tui/grid.ts";
import { highlight } from "../tui/highlight.ts";
import { inline } from "../tui/inline.ts";
import { type Block, parse } from "../tui/markdown.ts";
import { clean } from "../tui/text.ts";
import { h } from "./dom.ts";

export function spans(list: Span[]): HTMLElement[] {
  return list.map((s) => {
    const st = s.style ?? {};
    const cls = [st.fg && `c-${st.fg}`, st.bold && "b", st.italic && "i", st.strike && "s", st.underline && "u"]
      .filter(Boolean)
      .join(" ");
    return h("span", { class: cls || undefined, text: s.text });
  });
}

function code(lines: string[], lang: string): HTMLElement {
  const lit = highlight(lines, lang) ?? lines.map((l) => [{ text: l }]);
  return h(
    "pre",
    { class: "code" },
    h(
      "code",
      {},
      lit.map((line) => [...spans(line), "\n"]),
    ),
  );
}

function block(b: Block): HTMLElement {
  switch (b.kind) {
    case "para":
      return h("p", {}, spans(inline(b.text)));
    case "heading":
      return h("p", { class: `heading h${b.level}` }, spans(inline(b.text, { bold: true })));
    case "code":
      return code(b.lines, b.lang);
    case "quote":
      return h("blockquote", {}, b.blocks.map(block));
    case "list": {
      const ordered = b.items.some((i) => i.marker);
      return h(
        ordered ? "ol" : "ul",
        {},
        b.items.map((i) => h("li", {}, i.blocks.map(block))),
      );
    }
    case "table":
      return h(
        "div",
        { class: "table" },
        h(
          "table",
          {},
          b.rows.map((row, r) =>
            h(
              "tr",
              {},
              row.map((cell) => h(r ? "td" : "th", {}, spans(inline(cell)))),
            ),
          ),
        ),
      );
    case "hr":
      return h("hr");
  }
}

/** Markdown as the terminal client reads it: the same parser, drawn as HTML. */
export function markdown(text: string): HTMLElement {
  return h("div", { class: "md" }, parse(clean(text).split("\n")).map(block));
}
