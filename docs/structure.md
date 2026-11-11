# Logbook structure

The Logbook is the voyage record of Nautilus. It holds the specification, plan, and task list for each change to a repository. Any coding agent can use it, for example Pi or Claude.

The Logbook owns the document format: layout, templates, statuses, and checks. `nautilus-bridge` owns the process of writing and approving the documents and of implementing the work.

Architecture decision records (ADRs) are not part of the Logbook. They live in each repository's own `docs/adr/`. Decisions about Nautilus as a whole live in the `docs/adr/` of the affected module.

## Terms

**Change**: One unit of work on one target repository. A recorded change is identified by its change ID.

**Change ID**: The repository key followed by a four-digit number counted per key, for example `NBR-0001`. It uniquely identifies a change across the Logbook.

**Repository key**: A 2- to 5-character uppercase code for a target repository, for example `NBR`. The first character is a letter. Other characters are letters or digits.

**Ticket**: An optional reference to an issue in an external tracker, such as Jira. The Logbook checks its form but does not contact the tracker.

**Specification**: What the change must achieve and why (`spec.md`).

**Plan**: How the change will be made and checked (`plan.md`).

**Task list**: The ordered tasks that implement the plan (`tasks.md`).

**Approval**: The change owner's explicit confirmation of a document. Only the change owner approves. Agents draft and edit, but never approve.

## Layout

```
nautilus-logbook/
├── changes/                # own Git repository, ignored by the Logbook
│   └── <repository-id>/
│       └── <KEY>-<NNNN>-<slug>/
│           ├── spec.md
│           ├── plan.md
│           └── tasks.md      # only after spec and plan are approved
├── brand/                  # logos for the README
├── templates/
│   ├── spec.md
│   ├── plan.md
│   └── tasks.md
├── scripts/logbook.ts       # list, show, next, check, view
├── scripts/view.ts          # terminal viewer
├── tests/logbook.test.ts
├── tests/view.test.ts
├── package.json
├── package-lock.json
├── tsconfig.json
└── .agents/skills/logbook-status/SKILL.md
```

- `changes/` holds every change folder. It is a separate local Git repository without a remote. The Logbook's `.gitignore` ignores it completely, so the Logbook's own history holds only the tool. See [The `changes/` repository](#the-changes-repository).
- `<repository-id>` is lowercase kebab-case and names the target repository, for example `nautilus-bridge`. Because repository folders live inside `changes/`, any kebab-case name is valid, including tool folder names such as `docs`.
- `<KEY>` is the repository key: 2 to 5 characters, starting with an uppercase letter and followed by uppercase letters or digits.
- `<KEY>-<NNNN>` is the change ID. The number is four digits, starts at `0001`, and is counted per key. A change ID is unique across the Logbook.
- `<slug>` is lowercase kebab-case and names the change, for example `commit-symbolic-links`.
- A change folder holds only `spec.md`, `plan.md`, and `tasks.md`. Lasting knowledge found while preparing a change belongs in `nautilus-library`, and the specification can link to it. Reasons for the chosen approach belong in the specification or plan.

## Documents

Each document starts with frontmatter of simple `key: value` lines, followed by the sections of its template.

```markdown
---
status: draft
---

# Specification: <title>
```

| Field | Documents | Meaning |
| --- | --- | --- |
| `status` | all | See [Statuses](#statuses). |
| `approved` | all | Date of the change owner's approval, for example `2026-11-10`. Present when the status is `approved` or `done`. |
| `reason` | spec | One line explaining why the change was abandoned. Present only when the status is `abandoned`. |
| `ticket` | spec | Optional external tracker reference, such as `ABC-12345`. Form: uppercase letters or digits starting with a letter, a hyphen, then digits. The Logbook does not contact the tracker. |

The repository and the links between the documents come from the folder path, so the documents do not repeat them.

### Sections

| Document | Sections |
| --- | --- |
| `spec.md` | Problem and outcome; Scope (in scope, out of scope); Requirements; Acceptance criteria; Context and constraints; Open questions |
| `plan.md` | Context and evidence (current behavior, approved outcome, applicable instructions and decisions, assumptions); Approach (affected files or areas, interfaces and dependencies, data or migration impact, documentation and decisions); Verification; Risks and open points |
| `tasks.md` | Task list; Verification |

`tasks.md` holds the approved task list only. It does not track implementation progress.

## Statuses

| Document | Statuses |
| --- | --- |
| `spec.md` | `draft` → `approved` → `done` or `abandoned` |
| `plan.md` | `draft` → `approved` |
| `tasks.md` | `draft` → `approved` |

The specification's status is the status of the whole change.

## Flow

1. **Draft the specification and plan together.** Both start as `draft`.
2. **Approve them together.** One approval by the change owner sets both to `approved` with the same `approved` date. The change is committed in the `changes/` repository.
3. **Draft the task list** only after the specification and plan are approved. The change owner approves it separately.
4. **Finish the change.** With the `logbook-status` skill, the change owner sets the specification to `done` or `abandoned`.

### Changes after approval

Small fixes do not need a new approval. A small fix is a typo, a wording change that keeps the meaning, formatting, or a broken link. The commit message names the fix, for example `✏️ fix(logbook): typo in spec`.

Any other change to an approved document needs a new approval. This includes changes to the problem, scope, requirements, acceptance criteria, approach, verification, or tasks. The agent:

1. Stops and asks the change owner. It never changes an approved document's content without the change owner's agreement.
2. After agreement, edits the documents and sets the specification and plan back to `draft`. An existing task list also goes back to `draft`.
3. Shows the change owner the changes compared with the approved version, using a diff from the `changes/` repository, for example `git -C changes diff`.
4. Sets `approved` again only after the change owner approves, and commits in the `changes/` repository.

The Git history of the `changes/` repository keeps every earlier version.

## Finishing a change

The `logbook-status` skill sets a specification to `done` or `abandoned`. It always asks the change owner to confirm first.

- `done` requires an approved specification, plan, and task list. The `approved` date stays.
- `abandoned` is allowed from any status and requires a `reason`.

A change is `done` once its implementation is merged into the target repository. For now, nothing checks the merge: the change owner confirms it and sets the status with the skill. An automatic trigger after the merge is open.

## The `logbook` service

`scripts/logbook.ts` provides the `list`, `show`, `next`, `check`, and `view` commands. They read change folders only from `changes/`. Paths in their output are relative to the Logbook root, for example `changes/nautilus-logbook/NLO-0004-separate-change-data/spec.md`. Without a `changes/` folder, `list`, `show`, `next`, and `view` behave as for an empty Logbook. It uses the Node.js standard library. Run a command with `npm run logbook -- <command>`. The `tsx` package runs the TypeScript file. The project also uses TypeScript for type checks and the Node.js test runner for tests. Run `npm test` and `npm run typecheck` to verify changes.

The service prints compact text with one line per change by default. `--json` prints JSON for other modules. Run `npm run check` to run the tests, the TypeScript type check, and `logbook check`.

| Command | Purpose |
| --- | --- |
| `list` | List changes. Filters: `--repo`, `--status`. |
| `show <change-id>` | Show a change by its change ID, with each document's status and path. |
| `next <key> [--repo <id> --slug <slug>]` | Print the next free change ID for a repository key. With `--repo` and `--slug`, also print the change folder path. It does not create anything. |
| `check` | Validate the Logbook. |
| `view` | Open the read-only terminal viewer. |

`show` accepts a change ID in the form `<KEY>-<NNNN>`. `next` accepts a valid repository key. `--repo` and `--slug` must be lowercase kebab-case and are given together or not at all:

```console
$ npm run logbook -- next NLO --repo nautilus-logbook --slug example
NLO-0005 changes/nautilus-logbook/NLO-0005-example
$ npm run logbook -- --json next NLO --repo nautilus-logbook --slug example
{"key":"NLO","next":"NLO-0005","path":"changes/nautilus-logbook/NLO-0005-example"}
```

### The viewer

Run `npm run logbook -- view` in an interactive terminal. The list groups changes by repository and shows each document status. It shows open changes by default. Press `a` to show all changes. Press `/` to filter by change ID, slug, repository, or ticket. The filter ignores letter case. Press `Enter` to keep the filter or `Esc` to clear it. Use `↑`/`↓` or `k`/`j` to select a change. Press `Enter` to open its reader.

The reader opens `spec.md` first. Press `1`, `2`, or `3` to select `spec.md`, `plan.md`, or `tasks.md`. Use `↑`/`↓`, `k`/`j`, `PgUp`/`PgDn`, `g`, or `G` to scroll. Press `Esc` or `q` to return to the list. Press `q` in the list to quit. The help line shows the keys for the current screen.

The viewer refreshes the Logbook every 2 seconds. It keeps the selection by change ID and keeps the reader scroll position when the document text does not change. At 60 columns or more, list rows show all fields. From 40 to 59 columns, rows show only the change ID and specification status. Below 40 columns, the viewer shows `Pane too narrow` until the terminal is resized. `NO_COLOR` disables colors and text styles. The viewer never writes files.

If a hard kill leaves the terminal in raw mode, run `reset` to restore it.

`check` reports these errors and exits with code 1:

- Change folder names that do not match `<KEY>-<NNNN>-<slug>`, change IDs used by more than one folder, and change numbers below `0001`.
- A repository folder whose changes use more than one key, or a key used in more than one repository folder.
- A `ticket` value outside the form `^[A-Z][A-Z0-9]*-[0-9]+$`, or a `ticket` field in `plan.md` or `tasks.md`.
- Repository folder names that are not lowercase kebab-case.
- Change folders in the old layout: a repository folder at the Logbook root, outside `changes/`, that holds change folders. The error reads `change folder outside changes/: <path>; move it to changes/<path>`. Dot folders and the tool folders `brand`, `coverage`, `dist`, `docs`, `node_modules`, `scripts`, `templates`, and `tests` are not scanned.
- Files in a change folder other than `spec.md`, `plan.md`, and `tasks.md`, and a missing `spec.md` or `plan.md`.
- Missing or invalid frontmatter, invalid statuses, and `approved` or `reason` fields that do not match the status.
- A specification and plan whose approval states differ.
- A task list without an approved specification and plan.
- A `done` specification without an approved task list.

`check` also reports these warnings. With warnings only, it passes and exits with code 0. Text output prints `WARNING:` lines, and `--json` lists them in `warnings`.

- `changes/` is missing. The warning names the setup command `git init changes`.
- `changes/` exists but is not a Git repository, so approvals cannot be committed.

Agents create change folders by copying the templates and run `npm run logbook -- check` afterwards.

## Git

The Logbook is a Git repository for the tool: scripts, templates, docs, and skills. It will get a private remote but is not pushed yet.

### The `changes/` repository

The change documents live in `changes/`, a separate local Git repository without a remote. The Logbook ignores `changes/` completely, so the tool can be shared without the change content. Approvals, status changes, and fixes to change documents are commits in `changes/`, and its history keeps every earlier version. A remote or backup for `changes/` is not decided yet.

Set it up once in a new Logbook checkout:

```bash
git init changes
```

Commit change documents from the Logbook root with `git -C changes`, for example `git -C changes add nautilus-logbook/NLO-0004-separate-change-data` and `git -C changes commit`.

## Not in version 1

- Beads or any other task tracking.
- Implementation progress in `tasks.md`.
- ADRs.
- Pushing to a remote.
- Script commands that write documents.

## Open points

- How Bridge drives the flow and how implementation agents in target worktrees reach the Logbook.
- Whether work and personal changes share one private remote.
- How `done` is set automatically after a merge in the target repository.
