import { expect, test } from "bun:test";
import { plainLine } from "../src/client/plain.ts";

test("a report's markdown becomes one line of plain words", () => {
  const report =
    "Both commands ran without errors. Nothing was modified.\n\n**`ls /home/ada | head -20`:**\n```\narchive\nDesktop\n```\n\n- **date**: sob, 12 gru\n## Next\n1. see [the log](http://x/y) and *this*";
  expect(plainLine(report)).toBe(
    "Both commands ran without errors. Nothing was modified. ls /home/ada | head -20: archive Desktop date: sob, 12 gru Next see the log and this",
  );
});

test("marks that are not markdown stay: a glob, a snake_case name, arithmetic", () => {
  expect(plainLine("src/*.ts and my_var_name, 2 * 3 * 4")).toBe("src/*.ts and my_var_name, 2 * 3 * 4");
});
