import type { Item, Turn } from "./transcript.ts";

export type Changed = { path: string; added: number; removed: number; call: string };

/** Each changed file with its totals and the last call that changed it, the latest first. */
export function changedFiles(turns: Turn[]): Changed[] {
  const files = new Map<string, Changed>();
  const visit = (items: Item[]) => {
    for (const item of items) {
      if (item.kind === "subagent") visit(item.items);
      if (item.kind !== "tool") continue;
      const change = item.result?.change;
      if (change) {
        const was = files.get(change.path);
        files.delete(change.path);
        files.set(change.path, {
          path: change.path,
          added: (was?.added ?? 0) + change.added,
          removed: (was?.removed ?? 0) + change.removed,
          call: item.call,
        });
      }
      visit(item.children);
    }
  };
  for (const turn of turns) visit(turn.items);
  return [...files.values()].reverse();
}
