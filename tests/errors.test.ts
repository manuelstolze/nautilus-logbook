import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderError } from "../src/adapters/cli.ts";
import { CommandError, ERROR_CODES, exitCodeOf, LogbookError, rewrap } from "../src/domain/errors.ts";

describe("error codes", () => {
  test("lists every code with its category and exit code", () => {
    const table = Object.entries(ERROR_CODES).map(([code, { category }]) => [
      code,
      category,
      exitCodeOf(code as keyof typeof ERROR_CODES),
    ]);
    assert.deepEqual(table, [
      ["usage", "usage", 1],
      ["not-found", "not-found", 2],
      ["change-not-found", "not-found", 2],
      ["volume-not-found", "not-found", 2],
      ["volume-not-empty", "refused", 3],
      ["remote-has-commits", "refused", 3],
      ["remote-mismatch", "refused", 3],
      ["refused", "refused", 3],
      ["claim-held", "refused", 3],
      ["claim-raced", "refused", 3],
      ["push-rejected", "refused", 3],
      ["invalid-document", "refused", 3],
      ["approval-order", "refused", 3],
      ["external", "external", 4],
      ["remote-unreachable", "external", 4],
      ["unsupported-runtime", "external", 4],
    ]);
  });

  test("gives every code a meaning", () => {
    for (const [code, { meaning }] of Object.entries(ERROR_CODES)) assert.ok(meaning.length > 0, code);
  });

  test("a command error has its category's code and is a Logbook error", () => {
    const error = new CommandError("no", "refused", { change_id: "NLO-0001" });
    assert.ok(error instanceof LogbookError);
    assert.equal(error.code, "refused");
    assert.equal(error.category, "refused");
    assert.deepEqual(error.details, { change_id: "NLO-0001" });
  });

  test("a rewrapped error keeps its code and details, and any other error is external", () => {
    const wrapped = rewrap(
      new LogbookError("push-rejected", "rejected", { volume: "private" }),
      "no claim was made: rejected",
    );
    assert.deepEqual(
      [wrapped.code, wrapped.message, wrapped.details],
      ["push-rejected", "no claim was made: rejected", { volume: "private" }],
    );
    const other = rewrap(new Error("crash"), "no claim was made: crash");
    assert.deepEqual([other.code, other.category, other.message], ["external", "external", "no claim was made: crash"]);
  });
});

describe("renderError", () => {
  function render(json: boolean, error: unknown): { exitCode: number; stdout: string; stderr: string } {
    let stdout = "";
    let stderr = "";
    const exitCode = renderError(
      { stdout: (text) => void (stdout += text), stderr: (text) => void (stderr += text) },
      json,
      error,
    );
    return { exitCode, stdout, stderr };
  }

  test("prints a Logbook error's code, message, and details with --json", () => {
    assert.deepEqual(
      render(true, new LogbookError("change-not-found", "change not found: NLO-0009", { change_id: "NLO-0009" })),
      {
        exitCode: 2,
        stdout:
          '{"error":{"code":"change-not-found","message":"change not found: NLO-0009","details":{"change_id":"NLO-0009"}}}\n',
        stderr: "",
      },
    );
  });

  test("treats any other error as external", () => {
    assert.deepEqual(render(true, new Error("disk full")), {
      exitCode: 4,
      stdout: '{"error":{"code":"external","message":"disk full","details":{}}}\n',
      stderr: "",
    });
    assert.deepEqual(render(false, "odd"), { exitCode: 4, stdout: "", stderr: "ERROR: odd\n" });
  });
});
