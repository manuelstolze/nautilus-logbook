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
├── docs/
│   ├── adr/                # architecture decision records
│   └── structure.md
├── scripts/logbook.ts      # entry point and composition root
├── src/
│   ├── domain/             # Logbook rules, no I/O
│   ├── commands/           # list, show, next, check, and the change store port
│   └── adapters/           # file store and CLI
├── tests/                  # unit, use-case, golden-output, and import tests
├── package.json
├── package-lock.json
├── tsconfig.json
└── .agents/skills/logbook-status/SKILL.md
```

- `changes/` holds every change folder. It is a separate Git repository that the change owner chooses. The Logbook's `.gitignore` ignores it completely, so the Logbook's own history holds only the tool. See [The `changes/` repository](#the-changes-repository).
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
| `remote` | spec | Optional URL of the target repository's remote that the change's branch is pushed to, such as `git@gitlab.example:billing/billing-api.git`. Form: an `https://` URL without user information, an `ssh://` URL without a password, or `<user>@<host>:<path>`, each without a query or fragment. Requires `branch`. |
| `branch` | spec | Optional name of the change's branch on `remote`, such as `feat/NBR-0013-merge-requests`. It must not contain spaces or `..`, start with `-` or `/`, or end with `/` or `.lock`. Requires `remote`. |
| `merge-request` | spec | Optional URL of the change's merge request, such as `https://gitlab.example/billing/billing-api/-/merge_requests/12`. Form: an `https://` URL without user information. Requires `remote`, `branch`, and `merge-request-status`. |
| `merge-request-status` | spec | Status of the merge request: `draft`, `open`, `merged`, or `closed`. Present only with `merge-request`. |

`remote`, `branch`, `merge-request`, and `merge-request-status` are the implementation fields. The Bridge writes them; the Logbook checks only their form and does not contact the Git host. They are allowed with every specification status and never required.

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
4. **Finish the change.** With the `logbook-status` skill, the change owner sets the specification to `done` or `abandoned`. The Bridge's `bridge merge-request` command also sets it to `done` once the merge request is merged.

### Changes after approval

Small fixes do not need a new approval. A small fix is a typo, a wording change that keeps the meaning, formatting, or a broken link. The commit message names the fix, for example `✏️ fix(logbook): typo in spec`.

Any other change to an approved document needs a new approval. This includes changes to the problem, scope, requirements, acceptance criteria, approach, verification, or tasks. The agent:

1. Stops and asks the change owner. It never changes an approved document's content without the change owner's agreement.
2. After agreement, edits the documents and sets the specification and plan back to `draft`. An existing task list also goes back to `draft`.
3. Shows the change owner the changes compared with the approved version, using a diff from the `changes/` repository, for example `git -C changes diff`.
4. Sets `approved` again only after the change owner approves, and commits in the `changes/` repository.

The implementation fields `remote`, `branch`, `merge-request`, and `merge-request-status` do not need a new approval either, in an `approved` or a `done` specification. They record facts about the implementation, not the change's meaning, so adding or updating them keeps the `approved` date ([rule I of the constitution](../CONSTITUTION.md#i-only-the-change-owner-approves)).

The Git history of the `changes/` repository keeps every earlier version.

## Finishing a change

A change is `done` once its implementation is merged into the target repository. Two ways set the status:

- The `logbook-status` skill sets a specification to `done` or `abandoned`. It always asks the change owner to confirm first.
- The Bridge's `bridge merge-request` command sets an `approved` specification to `done` when its `merge-request-status` is `merged` and the plan and task list are approved. The change owner running the command is the confirmation, so it asks for no extra confirmation.

The statuses have these conditions:

- `done` requires an approved specification, plan, and task list. The `approved` date stays.
- `abandoned` is allowed from any status and requires a `reason`.

## The `logbook` service

`scripts/logbook.ts` is the entry point over the code in `src/`. It provides the `list`, `show`, `next`, and `check` commands. They read change folders only from `changes/`. Paths in their output are relative to the Logbook root, for example `changes/nautilus-logbook/NLO-0004-separate-change-data/spec.md`. Without a `changes/` folder, `list`, `show`, and `next` behave as for an empty Logbook. It uses the Node.js standard library. Run a command with `npm run logbook -- <command>`. The `tsx` package runs the TypeScript file. The project also uses TypeScript for type checks and the Node.js test runner for tests. Run `npm test` and `npm run typecheck` to verify changes.

The service prints compact text with one line per change by default. `--json` prints JSON for other modules. Each `list` and `show` record has `id`, `key`, `ticket`, `remote`, `branch`, `merge_request`, `merge_request_status`, `repository`, `number`, `slug`, `path`, and `documents`. `ticket` and the four implementation fields come from `spec.md` and are `null` when absent. The text output does not show them. Run `npm run check` to run the tests, the TypeScript type check, and `logbook check`.

| Command | Purpose |
| --- | --- |
| `list` | List changes. Filters: `--repo`, `--status`. |
| `show <change-id>` | Show a change by its change ID, with each document's status and path. |
| `next <key> [--repo <id> --slug <slug>]` | Print the next free change ID for a repository key. With `--repo` and `--slug`, also print the change folder path. It does not create anything. |
| `check` | Validate the Logbook. |

`show` accepts a change ID in the form `<KEY>-<NNNN>`. `next` accepts a valid repository key. `--repo` and `--slug` must be lowercase kebab-case and are given together or not at all:

```console
$ npm run logbook -- next NLO --repo nautilus-logbook --slug example
NLO-0005 changes/nautilus-logbook/NLO-0005-example
$ npm run logbook -- --json next NLO --repo nautilus-logbook --slug example
{"key":"NLO","next":"NLO-0005","path":"changes/nautilus-logbook/NLO-0005-example"}
```

`check` reports these errors and exits with code 1:

- Change folder names that do not match `<KEY>-<NNNN>-<slug>`, change IDs used by more than one folder, and change numbers below `0001`.
- A repository folder whose changes use more than one key, or a key used in more than one repository folder.
- A `ticket` value outside the form `^[A-Z][A-Z0-9]*-[0-9]+$`, or a `ticket` field in `plan.md` or `tasks.md`.
- An implementation field in `plan.md` or `tasks.md`.
- `remote` without `branch`, `branch` without `remote`, `merge-request` without `remote` and `branch`, `merge-request` without `merge-request-status`, or `merge-request-status` without `merge-request`.
- A `merge-request-status` other than `draft`, `open`, `merged`, or `closed`.
- A `remote` that is not an `https://` URL without user information, an `ssh://` URL without a password, or `<user>@<host>:<path>`, or a `remote` with a query or fragment. This keeps passwords and tokens out of the Logbook's remotes.
- A `merge-request` that is not an `https://` URL without user information.
- A `branch` that contains spaces or `..`, starts with `-` or `/`, or ends with `/` or `.lock`.
- Repository folder names that are not lowercase kebab-case.
- Change folders in the old layout: a repository folder at the Logbook root, outside `changes/`, that holds change folders. The error reads `change folder outside changes/: <path>; move it to changes/<path>`. Dot folders and the tool folders `brand`, `coverage`, `dist`, `docs`, `node_modules`, `scripts`, `templates`, and `tests` are not scanned.
- Files in a change folder other than `spec.md`, `plan.md`, and `tasks.md`, and a missing `spec.md` or `plan.md`.
- Missing or invalid frontmatter, invalid statuses, and `approved` or `reason` fields that do not match the status.
- A specification and plan whose approval states differ.
- A task list without an approved specification and plan.
- A `done` specification without an approved task list.

`check` also reports these warnings. With warnings only, it passes and exits with code 0. Text output prints `WARNING:` lines, and `--json` lists them in `warnings`.

- `changes/` is missing. The warning names the setup commands `git init changes` and `git clone <url> changes`.
- `changes/` exists but is not a Git repository, so approvals cannot be committed.

Agents create change folders by copying the templates and run `npm run logbook -- check` afterwards.

## Code structure

The Logbook uses lean hexagonal architecture ([ADR 0001](adr/0001-hexagonal-architecture.md)). [Rule VI of the constitution](../CONSTITUTION.md#vi-the-core-does-no-io) sets the dependency rule, and `tests/architecture.test.ts` enforces it.

- **Core:** `src/domain/` holds the Logbook rules: names, documents, statuses, fields, frontmatter, change records, next change IDs, and the validation of `check`. `src/commands/` holds one use case per command. Each use case returns data and an exit status.
- **Port:** `src/commands/ports.ts` defines the change store, the core's only port. It loads the Logbook root, `changes/`, and the change folders with their documents as one snapshot.
- **Adapters:** `src/adapters/file-store.ts` implements the change store on the file system. `src/adapters/cli.ts` parses arguments and renders text or JSON.
- **Composition root:** `scripts/logbook.ts` wires the adapters to the use cases and maps errors to exit codes.

Use-case tests use the in-memory store in `tests/fakes/`. `tests/golden.test.ts` compares the output of every command with the recorded files in `tests/golden/`.

## Git

The Logbook is a Git repository for the tool: scripts, templates, docs, and skills. It will get a private remote but is not pushed yet.

### The `changes/` repository

The change documents live in `changes/`, a separate Git repository. The Logbook ignores `changes/` completely, so the tool can be shared without the change content. Approvals, status changes, and fixes to change documents are commits in `changes/`, and its history keeps every earlier version. The change owner chooses the repository ([rule II of the constitution](../CONSTITUTION.md#ii-change-documents-live-only-in-changes)): a local one, or a clone of any remote that serves as backup and sharing. The Logbook names no repository and never pushes.

Set it up once in a new Logbook checkout, either as a local repository or as a clone:

```bash
git init changes
# or
git clone <url> changes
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
