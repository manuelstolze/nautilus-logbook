# Contributing to nautilus-logbook

nautilus-logbook holds the specifications, plans, and task lists of Nautilus. Read [the README](./README.md), [the constitution](./CONSTITUTION.md), [the shared conventions](./docs/conventions.md), and [the structure](./docs/structure.md) before contributing. The constitution's rules are mandatory; this guide holds the Logbook's own conventions.

## Scope and change discipline

- Keep changes small, focused, and easy to review.
- Read the relevant instructions, skills, templates, and documents before changing them.
- Update documentation when a change affects how the module is used.
- Check changes with commands or examples suited to the files changed.
- Do not commit credentials, secrets, personal settings, or machine-specific paths.

## Shared conventions

The skill layout and the command-line contract follow [the shared conventions](./docs/conventions.md), as [rule VII](./CONSTITUTION.md#vii-every-change-follows-the-shared-conventions) of the constitution requires. The Logbook owns its copy of `docs/conventions.md`: a change to it may start in any module, and the same change follows in every other module's copy, in that module's own change ([ADR 0006](./docs/adr/0006-documentation-is-self-contained.md)). All other rules are in this guide, aligned with the other modules' contributing rules.

## Tooling

The Logbook uses the shared Nautilus toolchain:

| Tool | Version |
| --- | --- |
| Node | `>=26` |
| `typescript` | `^7.0.2` |
| `@types/node` | `^26.6.6` |
| `oxlint` | `^1.96.0` |
| `oxlint-tsgolint` | `^7.0.2009` |
| `prettier` | `^3.10.2` |

Every Nautilus module uses the same versions. A toolchain change may start in any module, and the same change follows in every other module, in that module's own change.

All tooling is TypeScript that Node runs directly: `tsconfig.json` sets `erasableSyntaxOnly`, so the type check rejects, for example, enums and parameter properties; the type check is `tsc --noEmit`, and tests use `node:test`. Beyond `strict`, `tsconfig.json` sets `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`, `noImplicitOverride`, and `exactOptionalPropertyTypes`. Add a runtime dependency only when the standard library is not enough, and commit `package-lock.json` with it. `bin/logbook.js` is the `logbook` command; it checks Node before it loads the Logbook, and the [README](./README.md#development-setup) shows how to run it from a checkout.

Keep production code under `src/`, the entry point and the `tag-version` script in `scripts/`, and tests under `tests/`.

Oxlint runs type-aware with `oxlint-tsgolint`, configured in `.oxlintrc.json`, as `npm run lint`: `no-floating-promises`, `no-misused-promises`, `switch-exhaustiveness-check`, and the rules of ESLint's recommended set that Oxlint offers ([ADR 0008](./docs/adr/0008-oxlint-type-aware-linting.md)). `no-floating-promises` treats the functions of `node:test` as known-safe calls. A file over 500 lines in `src` or `scripts` gets a warning, which does not fail the lint.

Prettier formats the code and JSON files (`.ts`, `.js`, `.mjs`, `.json`) with a print width of 120 and its other defaults, set in `.prettierrc.json`; `.prettierignore` leaves out Markdown, YAML, `package-lock.json`, `brand/`, and `templates/`. Run `npm run format` to rewrite them; `npm run check` fails on an unformatted file. `.git-blame-ignore-revs` lists the format-only commits; run `git config blame.ignoreRevsFile .git-blame-ignore-revs` once so that `git blame` skips them.

A catch around a file-system call handles only the error codes it expects, such as a missing file through `isMissingFile` from `src/adapters/missing-file.ts`, and rethrows any other. Split a try that reads a file and parses it, so the read rethrows and only the parse may fail silently. A catch around parsing alone may stay bare; every other catch that swallows errors broadly carries a one-line comment saying why.

Tests and process calls follow the [testing-boundaries skill](./.agents/skills/engineering/testing-boundaries/SKILL.md). The Logbook's only boundary file is `src/adapters/git-cli.ts`, which runs Git in a volume. No other file in `src` imports `node:child_process`, and `tests/architecture.test.ts` enforces this list.

## Repository files

Every Nautilus module has these files at its root.

| File | Holds |
| --- | --- |
| `README.md` | Getting started with the module and its own setup |
| `CONTRIBUTING.md` | The module's contributing rules, with the same sections for tooling (`Tooling`) and the documentation map (`Documentation`) |
| `AGENTS.md` | The entry point for any agent working in the repository |
| `CLAUDE.md` | A symbolic link to `AGENTS.md` |
| `CONSTITUTION.md` | The module's mandatory rules, including the rule that binds every change to `docs/conventions.md` |
| `GLOSSARY.md` | The module's terms |
| `docs/conventions.md` | The module's own copy of the [shared conventions](./docs/conventions.md) |
| `LICENSE` | The MIT license |
| `SECURITY.md` | The security policy, copied unchanged from Charts |
| `CODE_OF_CONDUCT.md` | The code of conduct, copied unchanged from Charts |

## Versions

The Logbook version describes its commands and their contract: its commands, options, `--json` fields, and error codes ([docs/structure.md](./docs/structure.md#errors-and-exit-codes)). Check it with `logbook --version` or `logbook describe --json`; use the `major.minor.patch` format.

- **Major:** a command, option, output field, or error code is removed or changes its meaning.
- **Minor:** a command, option, output field, or error code is added.
- **Patch:** a change callers cannot see, such as a fix or a documentation change.

While the major version is 0, until the public release, these rules apply instead: removing a command, option, output field, or error code, or changing its meaning, raises the minor version; adding one, a fix, or any other change callers cannot see raises the patch. 1.0.0 marks the public release, and from then on the major, minor, and patch rules above apply again.

Set the version in the merge request. The bump is its own commit, which changes only `package.json` and `package-lock.json`:

1. Edit `version` in `package.json`.
2. Run `npm install --package-lock-only` so that `package-lock.json` carries the same version.
3. Commit with `🔧 chore(<scope>): bump version to <x.y.z>`, with the scope from [Commit messages](#commit-messages).

After the merge, the [`tag-version` workflow](./.github/workflows/tag-version.yml) tags `v<version>` on `main` only after the checks pass; do not tag by hand. A version left untagged by a failed check is tagged by the next green push to `main`. Each new tag also sends a `module-released` notice to the `homebrew-nautilus` tap through `notify-tap`. This job needs the repository secret `NAUTILUS_TAP_TOKEN`. If the notice fails, run `scripts/bump` in the tap as the manual fallback.

## Branches and merge requests

Use a branch for changes that will be shared for review, in this format. The scope ties the branch and its commits to the ticket or change they serve, so a reader finds the change for any commit without another lookup:

```text
<type>/<scope>_<short-description>
```

The type is one from the [type table](#commit-messages). The short description is lowercase and hyphen-separated.

For a recorded change, the scope is required. Choose it in this order:

1. The ticket ID, when one is set.
2. Otherwise, `<ticket-key>-0`, when Charts provides a ticket key.
3. Otherwise, the Logbook change ID.

For an unrecorded change or work outside a change, use the ticket named by the change owner, else `<ticket-key>-0` when Charts provides a ticket key, else `<repository-key>-0` when Charts provides a repository key. If none exists, use `<type>/<short-description>` without a scope.

```text
docs/D6Y-1234_require-scoped-branches
docs/D6Y-0_require-scoped-branches
docs/NLO-0006_require-scoped-branches
```

When using a shared remote, open a merge request (a GitHub pull request) before merging. Keep it focused, explain why the change is needed, and list the checks you ran and any known limitations.

## Commit messages

Use this commit header:

```text
<emoji> <type>(<scope>): <imperative subject>
```

Any emoji is allowed, but use exactly one, and the type must be one from this table. The emoji in the table is the usual choice for its type.

| Emoji | Type | Use for |
| --- | --- | --- |
| ✨ | `feat` | A new feature |
| 🐛 | `fix` | A bug fix |
| ✏️ | `fix` | A typo or wording fix in content |
| 📝 | `docs` | Documentation-only changes |
| 💄 | `style` | Formatting changes without logic changes |
| ♻️ | `refactor` | Code restructuring without a feature or fix |
| ⚡️ | `perf` | Performance improvements |
| ✅ | `test` | Adding or updating tests |
| 🏗️ | `build` | Build-system or dependency changes |
| 👷 | `ci` | Automated check or release workflow changes |
| 🔧 | `chore` | Maintenance and tooling changes |
| ⏪️ | `revert` | Reverting an earlier change |
| 🔒️ | `security` | Security fixes |
| 🚀 | `deploy` | Deployment-related changes |

The scope is the branch scope. For a recorded change, it is the change's scope from [Branches and merge requests](#branches-and-merge-requests); when that scope differs from the change ID, keep the change ID in a `Change:` trailer. Outside a recorded change, follow the branch order: the ticket, then `<ticket-key>-0`, then `<repository-key>-0`. Never use the module name, such as `logbook`, as the scope. If none exists, leave the scope out: `<emoji> <type>: <subject>`.

```text
📝 docs(NLO-0020): define task and task ID in the glossary
🐛 fix(D6Y-0): check the approved plan
```

Keep each commit focused. Keep the header at 72 characters or fewer, including the emoji and scope, and body lines at 72 characters or fewer. Use a command in the subject, such as `add` or `fix`, and do not end it with a period. Explain why in the body when the subject does not make it clear. A commit made without delegation needs no `Task:` trailer. A delegated commit, made by an agent that implements a recorded change, ends with one `Task: <task-id>` trailer per task it touches, such as `Task: T03`; when the scope differs from the change ID, a `Change: <change-id>` trailer follows the `Task:` trailers.

These rules cover commits in this repository. Commits that the Logbook's commands make in a volume follow [docs/structure.md](./docs/structure.md). A version bump is its own commit, `🔧 chore(<scope>): bump version to <x.y.z>`, as [Versions](#versions) sets out.

## Change documents

Read [docs/structure.md](./docs/structure.md) for the layout, statuses, and approval flow. Change documents live in named volumes, as [rule II of the constitution](./CONSTITUTION.md#ii-change-documents-live-only-in-volumes) sets out. Register a volume with a name and a path; the path below is an example outside the Logbook root:

```bash
logbook init private ~/logbook/private
logbook volumes
```

The [getting-started guide](./docs/getting-started.md) walks through volumes and a first change. There is no default volume. A target repository stays in one volume. New repositories use `--volume <name>` when more than one volume is registered. `logbook init <name> <path>` always needs the path; it creates the folder and a Git repository when needed, or registers an existing Git repository or clone. A relative path resolves against the current directory. A volume must not lie inside the Logbook root, and `init` refuses such a path.

Record a new repository's key once with `logbook key add <KEY> --repo <repository-id> [--volume <name>]`. Create a change with `logbook new <KEY> --repo <repository-id> --slug <slug> --title "<title>" [--ticket <ID>] [--volume <name>]`. It fills the templates from `templates/`. The optional ticket is stored in `spec.md`; the Logbook checks its form only and does not contact a tracker. Write document text with `logbook write`, which reads the body from standard input, and record the change owner's approval with `logbook approve`. Each write command commits only in the volume that holds the change and syncs that volume with its remote. Do not edit documents or commit with Git in a volume yourself.

Approval follows [rule I of the constitution](./CONSTITUTION.md#i-only-the-change-owner-approves). Follow the [logbook-status skill](./.agents/skills/logbook-status/SKILL.md) to mark a change as done or abandoned.

## Skills

The skill layout is in the [shared skill layout](./docs/conventions.md#skill-layout). The Logbook owns its copy of the engineering skills in `.agents/skills/engineering/`: a change to one may start in any module, and the same change follows in every other module's copy. On Windows, before cloning, turn on Developer Mode and run `git config --global core.symlinks true`. Otherwise, Git checks out the links in `.claude/skills/` as text files.

Two engineering skills shape the code and its tests: [newspaper-code-structure](./.agents/skills/engineering/newspaper-code-structure/SKILL.md) orders each file from its public entry points down to its helpers, and [testing-boundaries](./.agents/skills/engineering/testing-boundaries/SKILL.md) keeps tests in memory and process calls behind the boundary files that [Tooling](#tooling) names.

`grill-me` and `grill-with-docs` are shortcuts for the change owner: `grill-me` calls `grilling`, and `grill-with-docs` calls `grilling` with `domain-modeling`. Agents cannot invoke them.

## Documentation

Each fact has one home. Other documents link to the home instead of copying it.

| Document | Holds |
| --- | --- |
| [README.md](./README.md) | What the Logbook is, setup, and the commands |
| [CONSTITUTION.md](./CONSTITUTION.md) | The mandatory rules |
| [CONTRIBUTING.md](./CONTRIBUTING.md) | Change discipline, tooling, repository files, versions, branches and merge requests, commit messages, change documents, skills, checks and testing, and this map |
| [GLOSSARY.md](./GLOSSARY.md) | The terms |
| [docs/conventions.md](./docs/conventions.md) | The shared skill layout and command-line contract, in the Logbook's own copy |
| [docs/structure.md](./docs/structure.md) | The layout, statuses, lifecycle, commands, and the Logbook's own error codes |
| [docs/constitution-history.md](./docs/constitution-history.md) | Earlier Sync Impact Reports of the constitution |
| [AGENTS.md](./AGENTS.md) | The entry point for coding agents |
| [CLAUDE.md](./CLAUDE.md) | A symbolic link to `AGENTS.md` for Claude Code |

## Validation

Install dependencies with `npm ci`. Every Nautilus module has a `typecheck` script (`tsc --noEmit`), a `test` script (`node --test "tests/**/*.test.ts"`), and a `check` script that runs, and stops at the first failure:

1. Any lint steps, such as Oxlint or a link check.
2. The type check.
3. The tests, with the glob `tests/**/*.test.ts`.
4. The module's own command check, when it has one, such as `logbook check`.

No test asserts a fixed version of the module. Tests read the expected version from `package.json`, so a version bump needs no test change.

In the Logbook, `npm run check` runs the Prettier check, Oxlint, the type check, the tests, and `logbook check`. Oxlint's warning for a source file over 500 lines does not fail the check. Before review, run:

```bash
npm run check
git diff --check
```

`logbook check` validates change folder names, repository keys, change IDs, ticket fields, [implementation fields](./docs/structure.md#documents), prerequisites, the workflow fields `queued`, `claimed-by`, and `target-machine`, frontmatter, statuses, approval order, repository folder names, and all registered volumes. It fails for change folders outside volumes and for duplicate repository IDs across volumes. It gives a setup hint when no volume is registered. It warns when a volume is not a Git repository. A task list must be approved only after the specification and plan; a `draft` task list may follow a change after approval. A `ticket` is optional in `spec.md`. The check validates its form, but it does not contact a tracker. The [implementation fields](./docs/structure.md#documents) are optional in `spec.md` too. The check validates their form and pairing, but it does not contact a Git host. Prerequisites must name existing changes without a cycle, and the workflow fields must have valid values and appear only in `spec.md`. For skill, template, or documentation changes, check links and examples. Exercise the changed instructions when practical. Record the checks and results when requesting review. Explain any unrelated failures.

## Merge request checklist

Before requesting review, confirm that:

- [ ] The change is limited to the required files.
- [ ] Relevant instructions, templates, and documentation are up to date.
- [ ] Checks suited to the change have been run, or missing checks are explained.
- [ ] `npm run check` passes, and approvals were given by the change owner.
- [ ] No credentials, personal settings, or machine-specific paths are included.
- [ ] The merge request lists checks, results, and known limitations.
