// The session's subagents as one list, shared by the terminal's overview and the page's sheet.
import { inner, type Item, type Subagent, type Turn } from "./transcript.ts";

type Question = Item & { kind: "question" };
/** A subagent in the list: how deep it is nested, the question it waits on, and whether its turn ended. */
export type ListedSubagent = { sub: Subagent; depth: number; question?: Question; ended: boolean };

function walk(items: Item[], depth: number, out: { sub: Subagent; depth: number }[]) {
  for (const item of items) {
    if (item.kind === "subagent") {
      out.push({ sub: item, depth });
      walk(item.items, depth + 1, out);
    } else walk(inner(item), depth, out);
  }
}

/**
 * Those of the latest turn and any still running from an earlier one, each with its nested ones
 * under it. One waiting on a question comes first, then the running ones, then the ended ones, in
 * the order they started within each.
 */
export function subagentList(turns: Turn[]): ListedSubagent[] {
  const questions = new Map<string, Question>();
  const collect = (items: Item[]) => {
    for (const i of items) {
      if (i.kind === "question" && i.subagent !== undefined && i.answer === undefined) questions.set(i.subagent, i);
      collect(inner(i));
    }
  };
  const groups: ListedSubagent[][] = [];
  turns.forEach((turn, at) => {
    collect(turn.items);
    const found: { sub: Subagent; depth: number }[] = [];
    walk(turn.items, 0, found);
    const mine: ListedSubagent[][] = [];
    for (const { sub, depth } of found) {
      if (depth === 0 || !mine.length) mine.push([]);
      mine.at(-1)!.push({ sub, depth, ended: !!turn.ended });
    }
    const latest = at === turns.length - 1;
    groups.push(...mine.filter((g) => latest || g.some((r) => !r.sub.ended)));
  });
  for (const row of groups.flat()) row.question = questions.get(row.sub.id);
  const rank = (g: ListedSubagent[]) => (g.some((r) => r.question) ? 0 : g.some((r) => !r.sub.ended) ? 1 : 2);
  return groups.map((g, i) => ({ g, i })).sort((a, b) => rank(a.g) - rank(b.g) || a.i - b.i).flatMap(({ g }) => g);
}
