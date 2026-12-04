import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { parseTasks, taskWarnings } from "../src/domain/task-warnings.ts";

describe("parseTasks", () => {
  test("splits both bold forms with their sub-bullets and ends at a heading", () => {
    const body = [
      "# Tasks",
      "",
      "## Task list",
      "",
      "- [ ] **T1 — First outcome.**",
      "  - Covers: R1, AC1",
      "  - Plan: D1",
      "  - Files: `a.ts`",
      "  - Check: `npm test`",
      "- [x] **T01** — Second outcome",
      "  - Covers: R2",
      "  - Check: `npm test`",
      "",
      "## Verification",
      "",
      "| AC | Check |",
    ].join("\n");
    const tasks = parseTasks(body);
    assert.deepEqual(tasks.map((task) => task.id), ["T1", "T01"]);
    assert.match(tasks[0].text, /Covers: R1, AC1\n.*Plan: D1\n.*Files: `a.ts`\n.*Check: `npm test`$/);
    assert.match(tasks[1].text, /^- \[x\] \*\*T01\*\* — Second outcome\n.*Covers: R2\n.*Check/);
    assert.doesNotMatch(tasks[1].text, /Verification|AC \| Check/);
  });
});

function taskOfLength(length: number): string {
  const head = "- [ ] **T1 — Outcome.**\n  - Covers: ";
  return `${head}${"x".repeat(length - head.length)}`;
}

describe("oversized tasks", () => {
  test("warns at 801 characters with the ID, length, and limit", () => {
    assert.deepEqual(taskWarnings(taskOfLength(801), ""), ["tasks.md: T1 has 801 characters, over the limit of 800"]);
  });

  test("does not warn at exactly 800 characters", () => {
    assert.deepEqual(taskWarnings(taskOfLength(800), ""), []);
  });
});
