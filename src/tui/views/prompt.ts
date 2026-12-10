import { layout } from "../editor.ts";
import type { Line } from "../grid.ts";
import { openQuestion, openView, running, type State } from "../state.ts";
import { clean, truncate, width as textWidth } from "../text.ts";
import { choiceLabel } from "./tool.ts";

/** The prompt box's rows, and where the cursor sits in them. */
export function promptBox(state: State, width: number): { lines: Line[]; cursor?: { x: number; y: number } } {
  const { glyphs, keys, strings, layout: settings } = state.settings;
  const view = openView(state);
  const question = openQuestion(view);
  if (question) {
    const head: Line = [{ text: `${glyphs.question} `, style: { fg: "warn", bold: true } }];
    const hints: Line = question.choices.flatMap((c) => {
      const chord = (c.kind === "allow" ? keys.answerAllow : c.kind === "allow_always" ? keys.answerAlways : keys.answerReject)[0] ?? "";
      return [{ text: chord, style: { fg: "warn", bold: true } }, { text: ` ${choiceLabel(strings, question, c)}   `, style: { fg: "text" } }];
    });
    const room = width - 2 - textWidth(hints.map((s) => s.text).join(""));
    const title = room > 8 ? [{ text: truncate(clean(question.title), room - 3, glyphs.ellipsis) + "   ", style: { fg: "warn" } }] : [];
    return { lines: [[...head, ...title, ...hints]] };
  }
  const lead = textWidth(glyphs.prompt) + 1;
  const inner = Math.max(1, width - lead);
  if (!state.editor.text) {
    const hint = running(view) ? `${keys.cancel[0] ?? ""} cancels the running turn` : view || state.sessions.length ? "" : `${keys.send[0] ?? ""} sends, ${keys.newline[0] ?? ""} adds a line`;
    return {
      lines: [[{ text: glyphs.prompt + " ", style: { fg: "accent" } }, { text: truncate(hint, inner, glyphs.ellipsis), style: { fg: "textMute" } }]],
      cursor: { x: lead, y: 0 },
    };
  }
  const max = Math.max(1, settings.promptMaxLines);
  const { rows, row, col } = layout(state.editor, inner, max);
  const top = Math.max(0, Math.min(row - max + 1, rows.length - max));
  const shown = rows.slice(top, top + max);
  const lines = shown.map((r, i): Line => [
    { text: top + i === 0 ? glyphs.prompt + " " : " ".repeat(lead), style: { fg: "accent" } },
    { text: r.text, style: { fg: "text" } },
  ]);
  return { lines, cursor: { x: lead + col, y: row - top } };
}
