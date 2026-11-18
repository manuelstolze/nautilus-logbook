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
│   ├── commands/           # one use case per command, the sync rules, and the ports
│   └── adapters/           # file store, Git, and CLI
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
| `branch` | spec | Optional name of the change's branch on `remote`, such as `feat/NBR-0013-merge-requests`. It must not contain spaces or `..`, start with `-` or `/`, or end with `/` or `.lock`. It may be recorded without `remote`, for a target repository without an `origin` remote. |
| `merge-request` | spec | Optional URL of the change's merge request, such as `https://gitlab.example/billing/billing-api/-/merge_requests/12`. Form: an `https://` URL without user information. Requires `remote`, `branch`, and `merge-request-status`. |
| `merge-request-status` | spec | Status of the merge request: `draft`, `open`, `merged`, or `closed`. Present only with `merge-request`. |
| `harness-type` | spec | Optional harness type of the implementation agent that the change owner chose, such as `pi` or `claude`. Form: a lowercase letter, then lowercase letters, digits, or hyphens, at most 32 characters. The Logbook does not know which harness types exist. |
| `prerequisites` | spec | Optional change IDs that must be done before this change may be delegated, separated by a comma and a space, for example `NBR-0019, NLI-0005`. Each must be a change in the Logbook, listed once, other than the change itself, and the prerequisites must not form a cycle. |
| `queued` | spec | Optional queue flag. Its only value is `yes`: the change owner queued the change for the Bridge's watcher. |
| `claimed-by` | spec | Optional name of the machine that took the change for delegation, such as `laptop-1`. Lowercase letters, digits, dots, and hyphens, starting with a letter or digit, at most 63 characters. |

`remote`, `branch`, `merge-request`, `merge-request-status`, and `harness-type` are the implementation fields. The Bridge writes them; the Logbook checks only their form and does not contact the Git host or know which harness types exist. They are allowed with every specification status and never required.

`queued` and `claimed-by` are the workflow fields. They record workflow state for the Bridge's watcher, not the change's meaning. `prerequisites` is part of the change's meaning. The Logbook only records these fields; the Bridge decides when a change is ready and delegates it. Set them only with `logbook prerequisites`, `queue`, `unqueue`, `claim`, and `release`.

The repository and the links between the documents come from the folder path, so the documents do not repeat them.

### Sections

| Document | Sections |
| --- | --- |
| `spec.md` | Problem and outcome; Scope (in scope, out of scope); Requirements; Acceptance criteria; Context and constraints; Open questions |
| `plan.md` | Context and evidence (current behavior, approved outcome, applicable instructions and decisions, assumptions); Approach (affected files or areas, diagram, interfaces and dependencies, data or migration impact, documentation and decisions); Verification; Risks and open points |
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
2. **Approve them together.** One approval by the change owner sets both to `approved` with the same `approved` date. The agent records it with `logbook approve <change-id> spec plan`, which commits in the `changes/` repository.
3. **Draft the task list** only after the specification and plan are approved. The change owner approves it separately, recorded with `logbook approve <change-id> tasks`.
4. **Finish the change.** With the `logbook-status` skill, the change owner sets the specification to `done` or `abandoned`. The Bridge's `bridge merge-request` command also sets it to `done` once the merge request is merged.

### Changes after approval

Small fixes do not need a new approval. A small fix is a typo, a wording change that keeps the meaning, formatting, or a broken link. `logbook write <change-id> <document> --fix "<what>"` keeps every status and date, and its commit message names the fix, for example `✏️ fix(logbook): typo in NLO-0001 spec`.

Any other change to an approved document needs a new approval. This includes changes to the problem, scope, requirements, acceptance criteria, approach, verification, or tasks. The agent:

1. Stops and asks the change owner. It never changes an approved document's content without the change owner's agreement.
2. After agreement, writes the documents with `logbook write` without `--fix`. Writing to an approved document sets the specification and plan back to `draft` and removes their `approved` dates. An existing task list also goes back to `draft`, and the queue flag `queued` is removed, so the watcher never delegates a change on an approval the change owner did not give for this version. After the new approval, the change owner queues it again.
3. Shows the change owner the changes compared with the approved version, using the history of the `changes/` repository.
4. Approves again with `logbook approve` only after the change owner approves.

The implementation fields `remote`, `branch`, `merge-request`, `merge-request-status`, and `harness-type` do not need a new approval either, in an `approved` or a `done` specification. They record facts about the implementation, not the change's meaning, so adding or updating them keeps the `approved` date ([rule I of the constitution](../CONSTITUTION.md#i-only-the-change-owner-approves)). The workflow fields `queued` and `claimed-by` need no new approval either: `queue`, `unqueue`, `claim`, and `release` keep every status and `approved` date.

Prerequisites are part of the change's meaning. `logbook prerequisites` on an approved specification sets the documents back to `draft` like `write` without `--fix`: it removes the `approved` dates, sets an existing task list to `draft`, and removes `queued`.

The Git history of the `changes/` repository keeps every earlier version.

## Finishing a change

A change is `done` once its implementation is merged into the target repository. Two ways set the status:

- The `logbook-status` skill sets a specification to `done` or `abandoned`. It always asks the change owner to confirm first.
- The Bridge's `bridge merge-request` command sets an `approved` specification to `done` when its `merge-request-status` is `merged` and the plan and task list are approved. A merged merge request of a change with an approved specification, plan, and task list is the change owner's confirmation that the change is done, because the change owner merges it on the host ([rule I of the constitution](../CONSTITUTION.md#i-only-the-change-owner-approves)). It asks for no extra confirmation.

The statuses have these conditions:

- `done` requires an approved specification, plan, and task list. The `approved` date stays. `logbook done <change-id>` sets it.
- `abandoned` is allowed from any status and requires a `reason`. `logbook abandon <change-id> --reason "<one line>"` sets it and removes the `approved` date.

A claim stays after a change is done; it records which machine delegated it. `logbook release <change-id>` removes a claim, for example when a delegation is given up. It keeps `remote`, `branch`, and the merge request fields. Like `done` and `abandon`, agents run it only after the change owner confirms; the `logbook-status` skill covers it.

## The `logbook` service

`scripts/logbook.ts` is the entry point over the code in `src/`. Its commands are the only interface to the change documents ([rule V of the constitution](../CONSTITUTION.md#v-the-logbook-is-reached-only-through-its-commands)): `list`, `show`, `next`, and `check` read, and `new`, `write`, `approve`, `done`, `abandon`, `record`, `prerequisites`, `queue`, `unqueue`, `claim`, `release`, and `sync` write. They read and write change folders only in `changes/`. Paths in their output are relative to the Logbook root, for example `changes/nautilus-logbook/NLO-0004-separate-change-data/spec.md`. Without a `changes/` folder, `list`, `show`, and `next` behave as for an empty Logbook. It uses the Node.js standard library. Run a command with `npm run logbook -- <command>`. The `tsx` package runs the TypeScript file. The project also uses TypeScript for type checks and the Node.js test runner for tests. Run `npm test` and `npm run typecheck` to verify changes.

The service prints compact text with one line per change by default. `--json` prints JSON for other modules. Each `list` and `show` record has `id`, `key`, `ticket`, `remote`, `branch`, `merge_request`, `merge_request_status`, `harness_type`, `prerequisites`, `queued`, `claimed_by`, `repository`, `number`, `slug`, `path`, and `documents`. `ticket` and the five implementation fields come from `spec.md` and are `null` when absent. `prerequisites` lists `{ "id": "<change-id>", "status": "<specification status>" }` in the recorded order, with `status` `null` for an ID that no change has, or is an empty list. `queued` is `true` or `false`, and `claimed_by` is the machine name or `null`. The text output does not show them. Run `npm run check` to run the tests, the TypeScript type check, and `logbook check`.

`path` and the document paths in `documents` are deprecated. Other modules read and write document text through the commands instead. NLO-0007 keeps the paths so that the Bridge keeps working until it switches to the commands; a later Logbook change removes them after that switch.

| Command | Purpose |
| --- | --- |
| `list` | List changes. Filters: `--repo`, `--status`. |
| `show <change-id>` | Show a change by its change ID, with each document's status and path. |
| `next <key> [--repo <id> --slug <slug>]` | Print the next free change ID for a repository key. With `--repo` and `--slug`, also print the change folder path. It does not create anything. |
| `check` | Validate the Logbook. |
| `show <change-id> --document <spec\|plan\|tasks>` | Print a document's text. With `--json`, return `id`, `document`, `frontmatter`, and `body`. A missing document is an error. |
| `new <key> --repo <id> --slug <slug> --title <title> [--ticket <ID>]` | Create the next change folder with `spec.md` and `plan.md` from the templates, the title filled in, both `draft`. With `--ticket`, it stores the ticket in `spec.md` after checking its form. It does not contact a tracker. It never creates `tasks.md`. |
| `write <change-id> <spec\|plan\|tasks> [--fix <what>]` | Replace a document's body with standard input: everything after the frontmatter, starting with the title heading. See [Changes after approval](#changes-after-approval). Writing `tasks` creates `tasks.md` once the specification and plan are approved. |
| `approve <change-id> spec plan` or `approve <change-id> tasks` | Set the documents to `approved` with today's date. Running it states that the change owner approved; the command cannot check that. |
| `done <change-id>` | Set the specification to `done`. See [Finishing a change](#finishing-a-change). |
| `abandon <change-id> --reason <one line>` | Set the specification to `abandoned` with the reason. |
| `record <change-id> [--remote <url>] [--branch <name>] [--merge-request <url>] [--merge-request-status <status>] [--harness-type <name>]` | Set implementation fields in `spec.md` in one commit. The status and `approved` date stay, also in a `done` specification. It refuses a `--harness-type` of another form before it writes anything. |
| `prerequisites <change-id> [<change-id>...]` | Replace the prerequisites; without IDs, remove the field. An approved change goes back to `draft` and loses `queued`. It refuses a `done` or `abandoned` change and a list that fails the checks. |
| `queue <change-id>` | Set `queued: yes`. It needs an approved specification, plan, and task list and refuses a `done` or `abandoned` change. |
| `unqueue <change-id>` | Remove `queued`. It refuses while the change is claimed. |
| `claim <change-id> --machine <name> [--remote <url>] [--branch <name>]` | Set `claimed-by`, and `remote` and `branch` when given, in one commit. `--branch` may come without `--remote`; `--remote` needs `--branch`. It needs an approved specification, plan, and task list, but not the queue flag. It refuses a `done` or `abandoned` change, a change another machine claimed, and a different `remote` or `branch` for the same machine. The same claim again changes nothing and succeeds. See [Claims](#claims). |
| `release <change-id>` | Remove `claimed-by` and keep `remote`, `branch`, and the merge request fields. It refuses a change that is not claimed. Run it only after the change owner confirms. |
| `sync` | Pull and push `changes/` now and report `pulled`, `pushed`, `pulled and pushed`, `nothing to do`, `no remote`, or the error. |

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
- `remote` without `branch`, `merge-request` without `remote` or `branch`, `merge-request` without `merge-request-status`, or `merge-request-status` without `merge-request`. A `branch` without `remote` is valid.
- A `merge-request-status` other than `draft`, `open`, `merged`, or `closed`.
- A `remote` that is not an `https://` URL without user information, an `ssh://` URL without a password, or `<user>@<host>:<path>`, or a `remote` with a query or fragment. This keeps passwords and tokens out of the Logbook's remotes.
- A `merge-request` that is not an `https://` URL without user information.
- A `branch` that contains spaces or `..`, starts with `-` or `/`, or ends with `/` or `.lock`.
- A `harness-type` that is not a lowercase letter followed by lowercase letters, digits, or hyphens, with at most 32 characters.
- A `prerequisites` entry that is not a change ID of the form `<KEY>-<NNNN>`, an ID listed twice, the change's own ID, or an ID that no change in the Logbook has.
- Prerequisites that form a cycle, where a change needs itself through other changes. The error names the changes in the cycle, for example `prerequisites form a cycle: NBR-0001 -> NBR-0002 -> NBR-0001`.
- A `queued` value other than `yes`, or a `claimed-by` value that is not a machine name.
- A `prerequisites`, `queued`, or `claimed-by` field in `plan.md` or `tasks.md`.
- Repository folder names that are not lowercase kebab-case.
- Change folders in the old layout: a repository folder at the Logbook root, outside `changes/`, that holds change folders. The error reads `change folder outside changes/: <path>; move it to changes/<path>`. Dot folders and the tool folders `brand`, `coverage`, `dist`, `docs`, `node_modules`, `scripts`, `templates`, and `tests` are not scanned.
- Files in a change folder other than `spec.md`, `plan.md`, and `tasks.md`, and a missing `spec.md` or `plan.md`.
- Missing or invalid frontmatter, invalid statuses, and `approved` or `reason` fields that do not match the status.
- A specification and plan whose approval states differ.
- An approved task list without an approved specification and plan. A `draft` task list is allowed, because a change after approval sets every document back to `draft`.
- A `done` specification without an approved task list.

`check` also reports these warnings. With warnings only, it passes and exits with code 0. Text output prints `WARNING:` lines, and `--json` lists them in `warnings`.

- `changes/` is missing. The warning names the setup commands `git init changes` and `git clone <url> changes`.
- `changes/` exists but is not a Git repository, so approvals cannot be committed.

Agents create change folders with `logbook new` and change documents only with the write commands, never by editing files or running Git in `changes/`.

### Write commands

Each write command prints one line by default. With `--json`, it returns `id`, the `documents` it changed, the new `statuses` of the change's documents, the `commit`, and a `sync` object when it pulled, pushed, or warned. Errors exit with code 1 for an invalid request or a failed check, and 2 for an unexpected error.

- **Commits.** Each write command stages and commits only the documents it changed in `changes/`, with a fixed message. Writing identical text or recording unchanged values makes no commit.

  | Command | Commit message |
  | --- | --- |
  | `new` | `📝 docs(logbook): draft <change-id> spec and plan` |
  | `write` | `📝 docs(logbook): draft <change-id> <document>` |
  | `write --fix` | `✏️ fix(logbook): <what> in <change-id> <document>` |
  | `approve` | `📝 docs(logbook): approve <change-id> spec and plan` or `📝 docs(logbook): approve <change-id> tasks` |
  | `done` | `✅ chore(logbook): mark <change-id> done` |
  | `abandon` | `🚫 chore(logbook): abandon <change-id>` |
  | `record` | `🔗 chore(logbook): record <change-id> branch` when only `remote`, `branch`, or `harness-type` change, otherwise `🔗 chore(logbook): record <change-id> merge request` |
  | `prerequisites` | `📝 docs(logbook): set <change-id> prerequisites` |
  | `queue` | `🔧 chore(logbook): queue <change-id>` |
  | `unqueue` | `🔧 chore(logbook): unqueue <change-id>` |
  | `claim` | `🔧 chore(logbook): claim <change-id> on <machine>` |
  | `release` | `🔧 chore(logbook): release <change-id> claim` |

- **Checks.** A write command runs the validation of `logbook check` on the result. When the write adds an error, it restores every file it touched, makes no commit, and reports the errors. Errors the Logbook already had do not count.
- **Uncommitted edits.** A write command refuses to change a document that has uncommitted edits in `changes/`.
- **Git.** The write commands and `sync` need `changes/` to be a Git repository and stop with the setup hint otherwise. Git always runs with `changes/.git` as its repository.
- **Lock.** The write commands and `sync` hold the lock `changes/.git/logbook.lock` while they run. A second command waits up to 10 seconds, then stops with an error that names the lock. A lock left by a process that no longer runs is removed.

### Syncing with the remote

The Logbook keeps `changes/` in sync with its remote when the branch of `changes/` has an upstream, for example after `git clone <url> changes`. It acts only when a command runs.

- **On write.** Every write command pulls before it writes and pushes after it commits. A pull only fast-forwards. When local commits and the remote have diverged, the command rebases the local commits onto the remote once and runs the check. A conflicting rebase is aborted and the command stops; a failed check, for example two changes with the same ID from two machines, stops it too. A rejected push is rebased once, checked, and pushed again. The Logbook never force-pushes.
- **On read.** `list`, `show`, `next`, and `check` pull first when the last fetch, the time of `changes/.git/FETCH_HEAD`, is older than the sync interval. They only fast-forward and never push. When the remote cannot be reached or has diverged, they read the local state and warn.
- **Unreachable remote.** A write command warns and commits locally. A later write or `logbook sync` pushes the commit. `logbook sync` reports the error.
- **No prompts.** Git runs with `GIT_TERMINAL_PROMPT=0` and, when `GIT_SSH_COMMAND` is not set, `ssh -o BatchMode=yes`. A fetch or push stops after 60 seconds.
- **Interval.** `NAUTILUS_LOGBOOK_SYNC_INTERVAL` sets the read interval in seconds; the default is 30. `0` pulls on every read, and `off` turns syncing off for every command.
- **No remote.** Without a remote or upstream, every command works locally and prints nothing about syncing.

Warnings go to standard error in text output. `check --json` adds them to its `warnings`.

#### Claims

A claim keeps two machines from delegating the same change. It counts only once it is pushed to the remote of `changes/`, so `claim` syncs more strictly than the other write commands:

- **With an upstream.** `claim` pulls first and fails when the remote cannot be reached, so it sees another machine's claim before it writes. After it commits, it pushes. When the push fails for any reason, such as a rejected push whose rebase conflicts, an unreachable remote, or a timeout, it removes its own commit, leaves `spec.md` as it was, and exits with an error that starts with `no claim was made:`. A rejected push that rebases cleanly is checked again, including the claim's own rules, since the other commits may have changed the change, and then pushed again.
- **Without an upstream.** The local commit is the claim.
- **Syncing off with an upstream.** With `NAUTILUS_LOGBOOK_SYNC_INTERVAL=off`, `claim` refuses, because no other machine could see the claim.

`release`, like the other write commands, warns and commits locally when the remote cannot be reached.

## Code structure

The Logbook uses lean hexagonal architecture ([ADR 0001](adr/0001-hexagonal-architecture.md)). [Rule VI of the constitution](../CONSTITUTION.md#vi-the-core-does-no-io) sets the dependency rule, and `tests/architecture.test.ts` enforces it.

- **Core:** `src/domain/` holds the Logbook rules: names, documents, statuses, fields, frontmatter, change records, next change IDs, the validation of `check`, splitting and joining documents, the edits of each write command, and the commit messages. `src/commands/` holds one use case per command, the shared write flow, and the sync rules. Each use case returns data and an exit status. The use cases get today's date, the sync setting, and standard input as values.
- **Ports:** `src/commands/ports.ts` defines the core's two ports. `ChangeStore` loads the Logbook root, `changes/`, and the change folders with their documents as one snapshot, reads the templates, writes documents, and restores them. `ChangesGit` runs Git in `changes/`, holds the lock there, and removes a claim commit that could not be pushed.
- **Adapters:** `src/adapters/file-store.ts` implements the change store on the file system. `src/adapters/git-cli.ts` implements `ChangesGit` with the `git` command. `src/adapters/cli.ts` parses arguments, reads standard input and the sync setting, and renders text or JSON.
- **Composition root:** `scripts/logbook.ts` wires the adapters to the use cases and maps errors to exit codes.

Use-case tests use the in-memory store and the fake Git port in `tests/fakes/`. `tests/git-cli.test.ts`, `tests/commands-cli.test.ts`, and the claim tests in `tests/sync.test.ts` run the real adapters against a local bare repository as the remote. `tests/golden.test.ts` compares the output of every command with the recorded files in `tests/golden/`.

## Git

The Logbook is a Git repository for the tool: scripts, templates, docs, and skills. It will get a private remote but is not pushed yet.

### The `changes/` repository

The change documents live in `changes/`, a separate Git repository. The Logbook ignores `changes/` completely, so the tool can be shared without the change content. Every write command commits in `changes/`, and its history keeps every earlier version. The change owner chooses the repository ([rule II of the constitution](../CONSTITUTION.md#ii-change-documents-live-only-in-changes)): a local one, or a clone of any remote that serves as backup and sharing. The Logbook names no repository. With a remote, it keeps `changes/` in sync as described in [Syncing with the remote](#syncing-with-the-remote), and pushes only to that remote.

Set it up once in a new Logbook checkout, either as a local repository or as a clone:

```bash
git init changes
# or
git clone <url> changes
```

The write commands commit for you. Do not commit change documents with `git -C changes` yourself.

## Not in version 1

- Beads or any other task tracking.
- Implementation progress in `tasks.md`.
- ADRs.

## Open points

- How Bridge drives the flow and how implementation agents in target worktrees reach the Logbook.
