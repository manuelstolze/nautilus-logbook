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
    assert.deepEqual(
      tasks.map((task) => task.id),
      ["T1", "T01"],
    );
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

describe("repeated plan passages", () => {
  const plan = Array.from({ length: 30 }, (_, index) => `word${index}`);
  const task = (list: string[]) => `- [ ] **T2 — Outcome.**\n  - Covers: ${list.join(" ")}`;

  test("warns for 20 copied words with the passage start", () => {
    const copied = plan.slice(5, 25);
    assert.deepEqual(taskWarnings(task(["new", ...copied]), plan.join(" ")), [
      'tasks.md: T2 repeats the plan word for word: "word5 word6 word7 word8 word9 word10 word11 word12…"',
    ]);
  });

  test("does not warn for 19 copied words", () => {
    assert.deepEqual(taskWarnings(task(plan.slice(0, 19)), plan.join(" ")), []);
  });

  test("does not warn for 20 words with one changed", () => {
    const changed = plan.slice(0, 20);
    changed[10] = "other";
    assert.deepEqual(taskWarnings(task(changed), plan.join(" ")), []);
  });

  test("does not warn for an empty plan", () => {
    assert.deepEqual(taskWarnings(task(plan.slice(0, 25)), ""), []);
  });
});
