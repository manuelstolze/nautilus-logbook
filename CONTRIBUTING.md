# Contributing to nautilus-logbook

nautilus-logbook holds the specifications, plans, and task lists of Nautilus. Read [the README](./README.md), [the constitution](./CONSTITUTION.md), and [the structure](./docs/structure.md) before contributing. The constitution's rules are mandatory; this guide holds the conventions.

| Document | Holds |
| --- | --- |
| [README.md](./README.md) | What the Logbook is, setup, and the commands |
| [CONSTITUTION.md](./CONSTITUTION.md) | The mandatory rules |
| [CONTRIBUTING.md](./CONTRIBUTING.md) | Conventions, checks, versions, and commit messages |
| [GLOSSARY.md](./GLOSSARY.md) | The terms |
| [docs/structure.md](./docs/structure.md) | The layout, statuses, lifecycle, and commands |
| [AGENTS.md](./AGENTS.md) | The entry point for coding agents |
| [CLAUDE.md](./CLAUDE.md) | A symlink to `AGENTS.md` for Claude Code |

## Scope and change discipline

- Keep changes small, focused, and easy to review.
- Read the relevant instructions, skills, templates, and documents before changing them.
- Update documentation when a change affects how the module is used.
- Check changes with commands or examples suited to the files changed.
- Do not commit credentials, secrets, personal settings, or machine-specific paths.

## Branches and merge requests

Use a branch for changes that will be shared for review. Use this branch format:

```text
<type>/<optional-issue-number>-<short-description>
```

Use a lowercase, hyphen-separated description. Omit the issue number when there is no issue.

Examples:

```text
feat/add-next-command
fix/7-check-approval-order
docs/update-spec-template
```

When using a shared remote, open a merge request before merging. Keep it focused and explain why the change is needed. List the checks you ran and any known limitations.

## Commit messages

Use an emoji-prefixed conventional commit header:

```text
<emoji> <type>(<scope>): <imperative subject>
```

Examples:

```text
✨ feat(logbook): add next command
✏️ fix(logbook): typo in spec
📝 docs(templates): clarify plan sections
```

Use this type and emoji mapping:

| Emoji | Type | Use for |
| --- | --- | --- |
| ✨ | `feat` | A new feature |
| 🐛 | `fix` | A bug fix |
| 📝 | `docs` | Documentation-only changes |
| ✏️ | `fix` | A typo or wording fix in content, used instead of 🐛 |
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

Include exactly one matching emoji and type. Use `logbook` as the scope, or a narrower one such as `skill` or `docs`. Keep each commit focused. Keep the header at 72 characters or fewer, including the emoji and scope. Keep body lines at 72 characters or fewer. Use a command in the subject, such as `add` or `fix`, and do not end it with a period. Explain why the change is needed in the body when the subject does not make it clear.

## Change documents

Read [docs/structure.md](./docs/structure.md) for the layout, statuses, and approval flow. Change documents live in named volumes, as [rule II of the constitution](./CONSTITUTION.md#ii-change-documents-live-only-in-volumes) sets out. Register a volume from the Logbook root:

```bash
logbook init private
logbook volumes
```

The [getting-started guide](./docs/getting-started.md) walks through volumes and a first change. There is no default volume. A target repository stays in one volume. New repositories use `--volume <name>` when more than one volume is registered. Use `logbook init <name> <path>` to register an existing Git repository or clone. The optional path may be absolute or relative to the Logbook root.

Record a new repository's key once with `logbook key add <KEY> --repo <repository-id> [--volume <name>]`. Create a change with `logbook new <KEY> --repo <repository-id> --slug <slug> --title "<title>" [--ticket <ID>] [--volume <name>]`. It fills the templates from `templates/`. The optional ticket is stored in `spec.md`; the Logbook checks its form only and does not contact a tracker. Write document text with `logbook write`, which reads the body from standard input, and record the change owner's approval with `logbook approve`. Each write command commits only in the volume that holds the change and syncs that volume with its remote. Do not edit documents or commit with Git in a volume yourself.

Approval follows [rule I of the constitution](./CONSTITUTION.md#i-only-the-change-owner-approves). Follow the [logbook-status skill](./.agents/skills/logbook-status/SKILL.md) to mark a change as done or abandoned.

## Skills

Claude Code skill links are tracked in `.claude/skills/` and point to the skills in `.agents/skills/`. To add a link for a new skill, run:

```bash
ln -s ../../.agents/skills/<path> .claude/skills/<name>
```

On Windows, before cloning, turn on Developer Mode and run `git config --global core.symlinks true`. Otherwise, Git checks out symlinks as text files.

The skills in `.agents/skills/engineering/` are copies from nautilus-bridge, which is their source. Change them in the Bridge first, then copy the folder unchanged into the Logbook, in a change to the Logbook:

```bash
rsync -a --delete --exclude newspaper-code-structure "$NAUTILUS_HOME/nautilus-bridge/.agents/skills/engineering/" .agents/skills/engineering/
```

The command leaves out `newspaper-code-structure` until the Logbook adopts it.

`grill-me` and `grill-with-docs` are shortcuts for the change owner: `grill-me` calls `grilling`, and `grill-with-docs` calls `grilling` with `domain-modeling`. Agents cannot invoke them.

## Tooling

The tooling is written in TypeScript. It needs Node 26 or later, which runs the TypeScript files directly by stripping their types. Use only syntax that Node can strip: `tsconfig.json` sets `erasableSyntaxOnly`, so the type check rejects, for example, enums and parameter properties. The TypeScript and `@types/node` versions follow the [shared Nautilus toolchain](https://github.com/manuelstolze/nautilus-bridge/blob/main/docs/overview.md#toolchain). Install dependencies once with:

```bash
npm ci
```

`bin/logbook.js` is the `logbook` command. It is plain JavaScript, so it can check the Node version before it loads the TypeScript files; the [README](./README.md#setup) shows how to link it into `~/.local/bin`.

Keep production code under `src/`, the entry point and the `tag-version` script in `scripts/`, and tests under `tests/`. Use `node:test` for tests. Add a runtime dependency only when the standard library is not enough, and commit `package-lock.json` with it.

## Versions

The Logbook has a semantic version in `package.json`, which `logbook --version` and `logbook describe --json` report. The version is the version of the Logbook's contract: its commands, options, `--json` fields, and error codes ([docs/structure.md](./docs/structure.md#errors-and-exit-codes)).

- **Major:** a command, option, `--json` field, or error code is removed or changes its meaning.
- **Minor:** a command, option, `--json` field, or error code is added.
- **Patch:** a change that callers cannot see, such as a fix or a documentation change.

A change that changes the contract sets the new version in `package.json` in its merge request. After the merge, the [`tag-version` workflow](./.github/workflows/tag-version.yml) tags `v<version>` on `main`; nobody tags by hand.

## Validation

Run checks that match the files you changed. From the repository root, check for whitespace errors with:

```bash
git diff --check
```

Run the type check, the tests, and the logbook check with:

```bash
npm run check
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
