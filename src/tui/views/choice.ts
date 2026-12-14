import type { Item } from "../../client/transcript.ts";
import type { Strings } from "../defaults.ts";

export type Question = Item & { kind: "question" };

/** Leaving plan mode: its question shows the plan, and its choices read as about the plan. */
export const PLAN_TOOL = "ExitPlanMode";

/** A choice's words. On leaving plan mode (known by the tool, or the title Claude Code gives it), the theme's. */
export function choiceLabel(
  strings: Strings,
  question: Question,
  choice: Question["choices"][number],
  tool?: string,
): string {
  const plan = (tool ?? question.title) === PLAN_TOOL;
  if (plan && choice.kind === "allow") return strings.approvePlan;
  if (plan && choice.kind === "reject") return strings.keepPlanning;
  return choice.label;
}
