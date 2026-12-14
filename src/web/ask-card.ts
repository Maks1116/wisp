// What waits for the person, as a card over the prompt: the first open question of the session with
// a button per choice, and a file offered to this device. On a phone the question's choices live
// here, so an answer never needs a scroll back through the conversation.
import { type Item, inner, type Turn } from "../client/transcript.ts";
import { DEFAULTS } from "../tui/defaults.ts";
import { choiceLabel, PLAN_TOOL } from "../tui/views/choice.ts";
import { questionsForm } from "./ask-form.ts";
import { type Child, h } from "./dom.ts";
import { offerText, openOffers } from "./files.ts";
import type { WebState } from "./state.ts";

type Question = Item & { kind: "question" };
type Choice = Question["choices"][number];

const DOES: Record<string, string> = {
  allow: "this once",
  allow_always: "and alike, without asking again",
  reject: "the agent is told no",
};

const PLAN_DOES: Record<string, string> = {
  allow: "the agent starts on it",
  allow_always: "with the permissions it suggests",
  reject: "the agent goes on planning",
};

/** What a choice does, in a few words, or nothing for an agent's own question. */
export function consequence(question: Question, choice: Choice, tool?: string): string | undefined {
  return ((tool ?? question.title) === PLAN_TOOL ? PLAN_DOES : DOES)[choice.kind];
}

export const choiceText = (question: Question, choice: Choice, tool?: string) =>
  choiceLabel(DEFAULTS.theme.strings, question, choice, tool);

/** The open questions of the session, oldest first, each with the tool call it asks about. */
export function openQuestions(turns: Turn[]): { question: Question; tool?: Item & { kind: "tool" } }[] {
  const tools = new Map<string, Item & { kind: "tool" }>();
  const found: Question[] = [];
  const walk = (items: Item[]) => {
    for (const i of items) {
      if (i.kind === "tool") tools.set(i.call, i);
      if (i.kind === "question" && i.answer === undefined) found.push(i);
      walk(inner(i));
    }
  };
  for (const t of turns) walk(t.items);
  return found.map((question) => ({ question, tool: tools.get(question.call) }));
}

/** The open session's question waiting under `ask`. */
export function questionOf(state: WebState, ask: string): Question | undefined {
  const view = state.open ? state.views.get(state.open) : undefined;
  return view ? openQuestions(view.transcript.turns).find((o) => o.question.ask === ask)?.question : undefined;
}

/** The card's key, to redraw it only when what it shows changes. */
export function askKey(state: WebState): string {
  const view = state.open ? state.views.get(state.open) : undefined;
  const open = view ? openQuestions(view.transcript.turns) : [];
  return JSON.stringify([open.map((o) => [o.question.ask, o.tool?.title]), openOffers(state).map((o) => o.transfer)]);
}

/** A file offer first, as it runs out of time; else the oldest question. */
export function askCardEls(state: WebState): Child[] {
  const offer = openOffers(state)[0];
  if (offer)
    return [
      h(
        "div",
        { class: "card offer-card", role: "group", "aria-label": "file offered" },
        h("p", { class: "card-title", text: `${DEFAULTS.theme.glyphs.question} ${offerText(offer)}` }),
        offer.note && h("p", { class: "card-sub", text: offer.note }),
        h(
          "div",
          { class: "card-choices" },
          button("allow", "Accept", "into the inbox", { "data-file-answer": `${offer.transfer}\nyes` }),
          button("reject", "Refuse", "nothing is written", { "data-file-answer": `${offer.transfer}\nno` }),
        ),
      ),
    ];
  const view = state.open ? state.views.get(state.open) : undefined;
  const open = view ? openQuestions(view.transcript.turns) : [];
  const first = open[0];
  if (!first) return [];
  const { question, tool } = first;
  const name = tool?.name;
  const more = open.length > 1 ? `   1 of ${open.length}` : "";
  if (question.questions)
    return [
      h(
        "div",
        { class: "card ask-card", role: "group", "aria-label": "the agent asks" },
        more && h("p", { class: "card-sub", text: more.trim() }),
        questionsForm(question, "card"),
      ),
    ];
  // A plan reads as the plan, its first line under it: the whole plan is open in the conversation.
  const plan = (name ?? question.title) === PLAN_TOOL;
  const said = plan ? "the plan" : question.title;
  const input = (tool?.input ?? {}) as { plan?: unknown };
  const planText = plan && typeof input.plan === "string" ? input.plan : "";
  const sub = plan
    ? planText
        .split("\n")
        .map((l) => l.replace(/^#+\s*/, "").trim())
        .find((l) => l && l.toLowerCase() !== "plan")
    : tool && tool.title !== question.title
      ? tool.title
      : undefined;
  return [
    h(
      "div",
      { class: "card ask-card", role: "group", "aria-label": "waiting for you" },
      h(
        "button",
        { class: "card-head", "data-show-call": question.call, "aria-label": "show the call" },
        h("span", { class: "card-title", text: `${DEFAULTS.theme.glyphs.question} ${said}${more}` }),
        sub && h("span", { class: "card-sub", text: sub }),
      ),
      h(
        "div",
        { class: "card-choices" },
        question.choices.map((c) =>
          button(c.kind, choiceText(question, c, name), consequence(question, c, name), {
            "data-ask": question.ask,
            "data-choice": c.id,
          }),
        ),
      ),
    ),
  ];
}

function button(kind: string, label: string, does: string | undefined, attrs: Record<string, string>): HTMLElement {
  return h(
    "button",
    { class: `card-choice ${kind}`, ...attrs },
    h("span", { class: "choice-label", text: label }),
    does && h("span", { class: "does", text: does }),
  );
}
