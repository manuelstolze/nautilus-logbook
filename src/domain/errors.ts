// The Logbook's typed errors: each error has a code, and each code belongs to
// a category that sets the exit code. Callers branch on the code, never on
// the message (nautilus-bridge ADR 0017).

/** The kinds of failure. Each has its own exit code. */
export type ErrorCategory = "usage" | "not-found" | "refused" | "external";

export const ERROR_CATEGORIES: Record<ErrorCategory, { exitCode: 1 | 2 | 3 | 4; meaning: string }> = {
  usage: { exitCode: 1, meaning: "the command, an argument, or an option is invalid" },
  "not-found": { exitCode: 2, meaning: "a change, volume, or document does not exist" },
  refused: { exitCode: 3, meaning: "a rule of the Logbook refuses the command" },
  external: { exitCode: 4, meaning: "Git, a file, the volume registry, a remote, or the runtime failed" },
};

/**
 * Every error code with its category and meaning. A code that is not a
 * category's own code names a case that callers decide on.
 */
export const ERROR_CODES = {
  usage: { category: "usage", meaning: "the command, an argument, or an option is invalid" },
  "not-found": { category: "not-found", meaning: "a document or other entry does not exist" },
  "change-not-found": { category: "not-found", meaning: "no change has this change ID" },
  "volume-not-found": { category: "not-found", meaning: "no volume with this name is registered" },
  "volume-not-empty": { category: "refused", meaning: "the target folder for a volume is not empty" },
  "remote-has-commits": { category: "refused", meaning: "the remote already has commits; clone it instead" },
  "remote-mismatch": { category: "refused", meaning: "the volume's origin points to a different remote" },
  refused: { category: "refused", meaning: "a rule of the Logbook refuses the command" },
  "claim-held": { category: "refused", meaning: "a machine already holds the claim of this change" },
  "claim-raced": { category: "refused", meaning: "the remote changed the claim while this claim was pushed" },
  "push-rejected": { category: "refused", meaning: "the remote rejected the push again after a rebase" },
  "invalid-document": { category: "refused", meaning: "a document fails the Logbook's checks" },
  "approval-order": { category: "refused", meaning: "a document must be approved first" },
  external: { category: "external", meaning: "Git, a file, or the volume registry failed" },
  "remote-unreachable": { category: "external", meaning: "the remote of a volume cannot be reached" },
  "unsupported-runtime": { category: "external", meaning: "the running Node version is below the required one" },
} as const satisfies Record<string, { category: ErrorCategory; meaning: string }>;

export type ErrorCode = keyof typeof ERROR_CODES;
/** The values a caller needs to act on an error, such as `change_id`. */
export type ErrorDetails = Record<string, unknown>;

/** The exit code of an error code: its category's exit code. */
export function exitCodeOf(code: ErrorCode): number {
  return ERROR_CATEGORIES[ERROR_CODES[code].category].exitCode;
}

/** An error with a code, its category, and details. */
export class LogbookError extends Error {
  readonly code: ErrorCode;
  readonly category: ErrorCategory;
  readonly details: ErrorDetails;

  constructor(code: ErrorCode, message: string, details: ErrorDetails = {}) {
    super(message);
    this.code = code;
    this.category = ERROR_CODES[code].category;
    this.details = details;
  }
}

/** A Logbook error with its category's own code. */
export class CommandError extends LogbookError {
  constructor(message: string, category: ErrorCategory, details: ErrorDetails = {}) {
    super(category, message, details);
  }
}

/** A typed error with the same code and details as `error` and a new message. Any other error is external. */
export function rewrap(error: unknown, message: string): LogbookError {
  return error instanceof LogbookError
    ? new LogbookError(error.code, message, error.details)
    : new LogbookError("external", message);
}
