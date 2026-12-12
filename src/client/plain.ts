/**
 * Markdown flattened to one line of plain words, for a place too small to draw it: a collapsed
 * subagent's report. Marks go, the words inside them stay, and a code block keeps its text.
 */
export function plainLine(markdown: string): string {
  return markdown
    .replace(/^\s*```[^\n]*$/gm, " ")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|~~)(?=\S)(.+?)(?<=\S)\1/g, "$2")
    .replace(/(^|[\s(])([*_])(?=\S)([^*_\n]+?)(?<=\S)\2(?=$|[\s).,:!?])/gm, "$1$3")
    .replace(/`+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
