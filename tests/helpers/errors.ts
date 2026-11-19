import type { ErrorCode } from "../../src/domain/errors.ts";

/** What `assert.throws` and `assert.rejects` compare for a Logbook error: its message, and its code when given. */
export function failure(message: string, code?: ErrorCode): { message: string; code?: ErrorCode } {
  return code === undefined ? { message } : { message, code };
}
