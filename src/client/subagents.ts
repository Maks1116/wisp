import { type Item, inner, type Subagent, type Turn } from "./transcript.ts";

type Question = Item & { kind: "question" };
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
 * Those of the latest turn and any still running from an earlier one. Waiting on a question first,
 * then running, then ended, each in the order they started.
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
  const rank = (g: ListedSubagent[]) => {
    if (g.some((r) => r.question)) return 0;
    if (g.some((r) => !r.sub.ended)) return 1;
    return 2;
  };
  return groups
    .map((g, i) => ({ g, i }))
    .sort((a, b) => rank(a.g) - rank(b.g) || a.i - b.i)
    .flatMap(({ g }) => g);
}
