// The agent's own questions (Claude Code's AskUserQuestion): read from the tool's input, answers
// checked, and given back as the tool expects them (kb/agent-questions.md).
import { type AskQuestion, type Choice, DISMISS_CHOICE, type QuestionAnswer } from "../protocol.ts";

export const ASK_TOOL = "AskUserQuestion";

/** What Claude Code reads as a question left without an answer (sdk-tools.d.ts, AskUserQuestionOutput). */
export const NO_ANSWER = "[No preference]";

/** The one choice an older client sees: it leaves the questions unanswered. */
export const QUESTION_CHOICES: Choice[] = [{ id: DISMISS_CHOICE, label: "Dismiss", kind: "reject" }];

const MAX_TEXT = 2000;
const cut = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");

/** The questions in AskUserQuestion's input, or undefined when it holds none a person could answer. */
export function questionsFrom(input: unknown): AskQuestion[] | undefined {
  const raw = (input as { questions?: unknown })?.questions;
  if (!Array.isArray(raw)) return undefined;
  const questions = raw.slice(0, 4).flatMap((q): AskQuestion[] => {
    const question = cut(q?.question, MAX_TEXT);
    if (!question) return [];
    const options = (Array.isArray(q.options) ? q.options : [])
      .slice(0, 8)
      .map((o: unknown) => ({
        label: cut((o as { label?: unknown })?.label, 200),
        description: cut((o as { description?: unknown })?.description, MAX_TEXT),
      }))
      .filter((o: { label: string }) => o.label);
    return [{ question, header: cut(q.header, 40), options, multiSelect: q.multiSelect === true }];
  });
  return questions.length ? questions : undefined;
}

/** Answers that fit the questions (one per question, known labels, one pick unless multi), or why not. */
export function checkAnswers(questions: AskQuestion[], answers: unknown): QuestionAnswer[] | string {
  try {
    return checked(questions, answers);
  } catch (error) {
    return (error as Error).message;
  }
}

function checked(questions: AskQuestion[], answers: unknown): QuestionAnswer[] {
  const bad = (why: string) => new Error(why);
  if (!Array.isArray(answers) || answers.length !== questions.length)
    throw bad(`answers needs one answer per question (${questions.length})`);
  return answers.map((a, i) => {
    const q = questions[i]!;
    const picked = (a as { picked?: unknown })?.picked;
    const other = (a as { other?: unknown })?.other;
    if (!Array.isArray(picked) || !picked.every((p) => typeof p === "string")) throw bad("picked must be labels");
    if (other !== undefined && typeof other !== "string") throw bad("other must be text");
    if (typeof other === "string" && other.length > MAX_TEXT) throw bad(`an answer is at most ${MAX_TEXT} characters`);
    const labels = new Set(q.options.map((o) => o.label));
    const unknown = picked.find((p) => !labels.has(p));
    if (unknown !== undefined) throw bad(`${unknown} is not an option of "${q.question}"`);
    if (new Set(picked).size !== picked.length) throw bad("an option is picked once");
    const typed = typeof other === "string" ? other.trim() : "";
    if (!q.multiSelect && picked.length + (typed ? 1 : 0) > 1) throw bad(`"${q.question}" takes one answer`);
    if (!picked.length && !typed) throw bad(`"${q.question}" has no answer`);
    return { picked: picked as string[], ...(typed ? { other: typed } : {}) };
  });
}

/** The `answers` AskUserQuestion takes: by question text, several picks comma-separated. */
export function toolAnswers(questions: AskQuestion[], answers?: QuestionAnswer[]): Record<string, string> {
  return Object.fromEntries(
    questions.map((q, i) => {
      const a = answers?.[i];
      const said = a ? [...a.picked, ...(a.other ? [a.other] : [])].join(", ") : "";
      return [q.question, said || NO_ANSWER];
    }),
  );
}
