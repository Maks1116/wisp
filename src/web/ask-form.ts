// The agent's own questions as a form (kb/agent-questions.md): inline in the conversation, and on a
// phone in the card over the prompt. What is picked lives here by ask, so a redraw keeps it.
import type { Item } from "../client/transcript.ts";
import type { QuestionAnswer } from "../protocol.ts";
import { DEFAULTS } from "../tui/defaults.ts";
import { h } from "./dom.ts";

type Question = Item & { kind: "question" };
type Draft = { picked: string[][]; other: string[] };

const drafts = new Map<string, Draft>();

function draftOf(q: Question): Draft {
  let draft = drafts.get(q.ask);
  if (!draft) {
    draft = { picked: q.questions!.map(() => []), other: q.questions!.map(() => "") };
    drafts.set(q.ask, draft);
  }
  return draft;
}

/** The answers to send, or the first question still without one. */
export function formAnswers(q: Question): QuestionAnswer[] | number {
  const draft = draftOf(q);
  const answers = q.questions!.map((_, i) => {
    const other = draft.other[i]!.trim();
    return { picked: draft.picked[i]!, ...(other ? { other } : {}) };
  });
  const missing = answers.findIndex((a) => !a.picked.length && !a.other);
  return missing === -1 ? answers : missing;
}

/** Keeps a change to one field. A single answer is a pick or typed words, not both. */
export function formChanged(q: Question, field: HTMLInputElement) {
  const draft = draftOf(q);
  const i = Number(field.dataset.q);
  const single = !q.questions![i]?.multiSelect;
  if (field.type === "text") {
    draft.other[i] = field.value;
    if (single && field.value.trim()) draft.picked[i] = [];
  } else if (single) {
    draft.picked[i] = field.checked ? [field.value] : [];
    if (field.checked) draft.other[i] = "";
  } else {
    const now = draft.picked[i]!.filter((l) => l !== field.value);
    draft.picked[i] = field.checked ? [...now, field.value] : now;
  }
  const form = field.closest("form");
  if (!form || !single) return;
  for (const other of form.querySelectorAll<HTMLInputElement>(`input[data-q="${i}"]`)) {
    if (other === field) continue;
    if (other.type === "text") other.value = draft.other[i]!;
    else other.checked = draft.picked[i]!.includes(other.value);
  }
}

export const forgetDraft = (ask: string) => drafts.delete(ask);

/** The form: each question with its header, an option per row with its description, a field for another answer. */
export function questionsForm(q: Question, where: "inline" | "card"): HTMLElement {
  const draft = draftOf(q);
  const qs = q.questions!;
  return h(
    "form",
    { class: `ask-form ${where}`, "data-answer-ask": q.ask, "aria-label": "the agent asks" },
    h(
      "div",
      { class: "ask-qs" },
      qs.map((x, i) =>
        h(
          "fieldset",
          { class: "ask-q" },
          h(
            "legend",
            {},
            x.header && h("span", { class: "ask-header", text: x.header }),
            h("span", { class: "q-title", text: `${DEFAULTS.theme.glyphs.question} ${x.question}` }),
          ),
          x.options.map((o) =>
            h(
              "label",
              { class: "ask-option" },
              h("input", {
                type: x.multiSelect ? "checkbox" : "radio",
                name: `q${i}`,
                value: o.label,
                "data-q": String(i),
                checked: draft.picked[i]!.includes(o.label),
              }),
              h("span", { class: "choice-label", text: o.label }),
              o.description && h("span", { class: "does", text: o.description }),
            ),
          ),
          h("input", {
            type: "text",
            class: "ask-other",
            placeholder: "another answer",
            maxlength: "2000",
            "data-q": String(i),
            value: draft.other[i]!,
          }),
        ),
      ),
    ),
    h(
      "div",
      { class: "card-choices" },
      h("button", { type: "submit", class: "card-choice allow" }, h("span", { class: "choice-label", text: "Send" })),
      h(
        "button",
        { type: "button", class: "card-choice reject", "data-ask": q.ask, "data-choice": "dismiss" },
        h("span", { class: "choice-label", text: "Dismiss" }),
        h("span", { class: "does", text: "left unanswered" }),
      ),
    ),
  );
}
