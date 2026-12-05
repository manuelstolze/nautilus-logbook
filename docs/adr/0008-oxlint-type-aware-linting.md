---
status: accepted
---

# Oxlint checks the Logbook with type-aware rules

The Logbook had no linter: the type check alone guarded `npm run check`, so a forgotten `await` in a test or a command, a promise passed where a callback is expected, or a `switch` that misses a case went unnoticed. The rules that catch these, `no-floating-promises`, `no-misused-promises`, and `switch-exhaustiveness-check`, need type information. The Logbook stays on TypeScript 7, which ships no JavaScript API, and typescript-eslint runs only on TypeScript releases below 6.1. Oxlint's type-aware mode runs on `oxlint-tsgolint`, which is built on the TypeScript 7 compiler, so it runs these rules without a second compiler.

So the Logbook lints with Oxlint. `npm run lint` runs `oxlint --type-aware .`, configured in `.oxlintrc.json`, as the first lint step of `npm run check`:

- **The three type-aware rules are errors.** `no-floating-promises` treats the functions of `node:test`, such as `test` and `describe`, as known-safe calls, since the test runner tracks the promises they return; an un-awaited promise inside a test still fails the lint.
- **ESLint's recommended rules that Oxlint offers are errors too.** `no-undef` and `no-unused-vars` apply only to JavaScript files, since the compiler checks both in TypeScript.
- **A file over 500 lines in `src` or `scripts` is a warning.** The warning names files to split in a later change. The lint runs without `--deny-warnings`, so a warning never fails `npm run check`.

Every Nautilus module uses the same linter and configuration, so a rule means the same in each module.

## Considered options

- **Oxlint's type-aware mode on TypeScript 7 (chosen).** One fast linter with the type-aware rules and no compiler downgrade; the cost is a young tool whose type-aware mode is newer than typescript-eslint.
- **typescript-eslint on TypeScript 6.** Rejected: it would pin the Logbook to an older compiler line only to run a linter.
- **No linter, only stricter compiler flags.** Rejected: the compiler does not report floating promises or missing `switch` cases, the mistakes an implementation agent makes most easily.
