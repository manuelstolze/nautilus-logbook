import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CommandError, ERROR_CODES, exitCodeOf, LogbookError, rewrap } from "../src/domain/errors.ts";

describe("error codes", () => {
  test("lists every code with its category and exit code", () => {
    const table = Object.entries(ERROR_CODES).map(([code, { category }]) => [code, category, exitCodeOf(code as keyof typeof ERROR_CODES)]);
    assert.deepEqual(table, [
      ["usage", "usage", 1],
      ["not-found", "not-found", 2],
      ["change-not-found", "not-found", 2],
      ["volume-not-found", "not-found", 2],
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
    const wrapped = rewrap(new LogbookError("push-rejected", "rejected", { volume: "private" }), "no claim was made: rejected");
    assert.deepEqual([wrapped.code, wrapped.message, wrapped.details], ["push-rejected", "no claim was made: rejected", { volume: "private" }]);
    const other = rewrap(new Error("crash"), "no claim was made: crash");
    assert.deepEqual([other.code, other.category, other.message], ["external", "external", "no claim was made: crash"]);
  });
});
