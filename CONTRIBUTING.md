# Contributing to nautilus-logbook

nautilus-logbook holds the specifications, plans, and task lists of Nautilus. Read [the README](./README.md) and [the structure](./docs/structure.md) before contributing.

## Scope and change discipline

- Keep changes small, focused, and easy to review.
- Read the relevant instructions, skills, templates, and documents before changing them.
- Keep the module within its responsibilities in the README. Work that belongs to another module goes there.
- Update documentation when a change affects how the module is used.
- Check changes with commands or examples suited to the files changed.
- Do not commit credentials, secrets, personal settings, or machine-specific paths.

## Branches and pull requests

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

When using a shared remote, open a pull request before merging. Keep it focused and explain why the change is needed. List the checks you ran and any known limitations.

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

Read [docs/structure.md](./docs/structure.md) for the layout, statuses, and approval flow. Change documents live in `changes/<repository-id>/<KEY>-<NNNN>-<slug>/`. `changes/` is its own local Git repository without a remote, and the Logbook ignores it. Set it up once from the Logbook root:

```bash
git init changes
```

Create change folders from `templates/`. `npm run logbook -- next <KEY> --repo <repository-id> --slug <slug>` prints the next change ID and folder path. A change folder holds only `spec.md`, `plan.md`, and `tasks.md`. Commit change documents in the `changes/` repository with `git -C changes`, not in the Logbook.

Only the change owner approves. Agents draft and edit, but never set `approved` without the change owner's explicit approval. Small fixes to approved documents do not need a new approval: typos, wording that keeps the meaning, formatting, and broken links. Name the fix in the commit message. Any other change sets the documents back to `draft` and needs a new approval. Follow the [logbook-status skill](./.agents/skills/logbook-status/SKILL.md) to mark a change as done or abandoned.

## Skills

Skills live in `.agents/skills/`. For Claude Code, link them into the ignored `.claude/skills/`:

```bash
mkdir -p .claude/skills
for skill in .agents/skills/logbook-status .agents/skills/engineering/*; do
  ln -sfn "../../$skill" ".claude/skills/$(basename "$skill")"
done
```

## Tooling

The tooling is written in TypeScript. It needs Node 20 or later. Install dependencies once with:

```bash
npm install
```

Keep scripts under `scripts/` and tests under `tests/`. Use `node:test` for tests. Add a runtime dependency only when the standard library is not enough, and commit `package-lock.json` with it.

## Validation

Run checks that match the files you changed. From the repository root, check for whitespace errors with:

```bash
git diff --check
```

Run the type check, the tests, and the logbook check with:

```bash
npm run check
```

`logbook check` validates change folder names, repository keys, change IDs, ticket fields, frontmatter, statuses, approval order, and repository folder names. It fails for change folders outside `changes/`. It warns when `changes/` is missing or is not a Git repository. A `ticket` is optional in `spec.md`. The check validates its form, but it does not contact a tracker. For skill, template, or documentation changes, check links and examples. Exercise the changed instructions when practical. Record the checks and results when requesting review. Explain any unrelated failures.

## Pull request checklist

Before requesting review, confirm that:

- [ ] The change is limited to the required files.
- [ ] Relevant instructions, templates, and documentation are up to date.
- [ ] Checks suited to the change have been run, or missing checks are explained.
- [ ] `npm run check` passes, and approvals were given by the change owner.
- [ ] No credentials, personal settings, or machine-specific paths are included.
- [ ] The pull request lists checks, results, and known limitations.
