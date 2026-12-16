# Logbook structure

The Logbook is the voyage record of Nautilus. It holds the specification, plan, and task list for each change to a repository. Any coding agent can use it, for example Pi or Claude.

The Logbook owns the document format: layout, templates, statuses, and checks. `nautilus-bridge` owns the process of writing and approving the documents and of implementing the work.

Architecture decision records (ADRs) are not part of the Logbook. They live in each repository's own `docs/adr/`. Decisions about Nautilus as a whole live in the `docs/adr/` of the affected module.

New here? [Getting started](getting-started.md) takes you from installing to a first change.

## Terms

[GLOSSARY.md](../GLOSSARY.md) defines the terms used here.

## Layout

```
nautilus-logbook/
├── brand/                  # logos for the README
├── templates/
│   ├── spec.md
│   ├── plan.md
│   └── tasks.md
├── docs/
│   ├── adr/                # architecture decision records
│   └── structure.md
├── bin/logbook.js          # the `logbook` command: Node version check, then the entry point
├── scripts/
│   ├── logbook.ts          # entry point and composition root
│   └── tag-version.mjs     # tags v<version> on main after a merge
├── src/
│   ├── domain/             # Logbook rules, no I/O
│   ├── commands/           # one use case per command, the sync rules, and the ports
│   └── adapters/           # file store, Git, volume registry, CLI, and the missing-file helper
│       └── volume-registry.ts
├── tests/                  # unit, use-case, contract, golden-output, and import tests
│   ├── contracts/          # one contract suite per port, for its fake and its real adapter
│   └── fakes/              # the in-memory fakes of the ports
├── .github/                # pull request checks, version tagging, and Dependabot
├── .agents/skills/         # skills: logbook-status, and engineering/ copied from the Bridge
├── .claude/skills/         # tracked symlinks to the skills in .agents/skills/
├── AGENTS.md               # entry point for coding agents
├── CLAUDE.md               # symlink to AGENTS.md
├── .oxlintrc.json          # Oxlint's rules
├── .prettierrc.json        # Prettier's print width
├── .prettierignore         # files Prettier leaves alone
├── .git-blame-ignore-revs  # format-only commits that git blame skips
├── package.json
├── package-lock.json
└── tsconfig.json
```

- The volume registry, `${XDG_CONFIG_HOME:-~/.config}/nautilus-logbook/volumes.toml`, registers each volume by name and absolute path on this machine. `XDG_CONFIG_HOME` counts only when it is an absolute path; otherwise the config folder is `~/.config`. The registry is written through a temporary file and a rename, and the config folder is created when it is missing. When the registry is missing and an earlier version's `local/volumes.toml` exists in the Logbook root, the first command that loads the registry checks the old file, copies it to the new location, and prints one warning that names the new file. The old file is never changed or deleted, and once the new file exists it is never read again; the change owner can delete it. The change owner chooses where each volume lives; a volume must not lie inside the Logbook root, the folder the Logbook is installed in.
- A volume holds its change documents in this layout. For example, a volume at `~/logbook/example` (an example path, outside the Logbook root):

  ```
  ~/logbook/example/           # own Git repository
  └── <repository-id>/
      ├── repository.toml      # key record: current key and key ranges
      └── <KEY>-<NNNN>-<slug>/
  ```

- A volume is an independent Git repository. The Logbook commits each change there and keeps each volume's history and remote separate.
- `<repository-id>` is lowercase kebab-case and names the target repository, for example `nautilus-bridge`. It is a folder inside that repository's volume. Any kebab-case name is valid, including tool folder names such as `docs`.
- `<KEY>` is the repository key: 3 to 5 characters, starting with an uppercase letter and followed by uppercase letters or digits. Prefer 3 characters; use 4 or 5 only when no fitting 3-character key is free. The repository's key record names it; see [Key records](#key-records).
- `repository.toml` is the repository's key record. It is the only file in a repository folder besides its change folders ([rule II of the constitution](../CONSTITUTION.md#ii-change-documents-live-only-in-volumes)).
- `<KEY>-<NNNN>` is the change ID the folder was created with. After a key change, the folder keeps this name, and the change's ID follows the repository's current key; see [Key changes and former IDs](#key-changes-and-former-ids). The number is four digits and counts per key across every repository that holds or held the key: the next number is the highest number used with the key plus 1, starting at `0001`. Gaps stay free. A change ID is unique across the Logbook.
- `<slug>` is lowercase kebab-case and names the change, for example `commit-symbolic-links`.
- A change folder holds only `spec.md`, `plan.md`, and `tasks.md`. Lasting knowledge found while preparing a change belongs in `nautilus-library`, and the specification can link to it. Reasons for the chosen approach belong in the specification or plan.

### Key records

Each repository folder holds a key record, `repository.toml`, that names the repository's current key and its key ranges ([ADR 0004](adr/0004-repository-keys-live-in-a-key-record.md)). A key range names a key, its first change number, and an optional last number; a range without a last number is open. The current key has exactly one open range.

```toml
key = "NBR"

[[ranges]]
key = "NBR"
first = 1
```

- `logbook key add <KEY> --repo <id> [--volume <name>]` records the key of a repository that has no key record. Run it before the repository's first `new`. For a repository without a folder, it creates the folder with its key record. For a repository whose folder already holds changes, it accepts only the key those change folders use and starts the range at their lowest number. It refuses a key that does not match the key pattern, a key that a key record or change folder in any volume already holds, and a repository that already has a key record, naming `logbook key change`. A former key of another repository needs `--reuse`; without it, `key add` refuses and names the former holder. With `--reuse`, the range starts at the highest number ever used with the key plus 1.
- `logbook key change <KEY> --repo <id> [--reuse]` changes the current key of a repository with a key record; see [Key changes and former IDs](#key-changes-and-former-ids).
- `logbook key list` lists the key records.
- `new` and `next` need a key record: `new` and `next --repo` refuse a repository without one, naming `logbook key add`, and a key other than its current key; `next` without `--repo` refuses a key that no key record holds. `check` reports a repository folder without a key record.
- `list`, `show`, and `volumes` work without key records: without one, a change's ID is its folder's key and number.
- Existing volumes need a key record for each repository after the upgrade to 2.0.0. Until then, `check` fails and `new` and `next` refuse. Add the records with `logbook key add` for each repository, by hand or with the Bridge's migration script.

### Key changes and former IDs

`logbook key change <KEY> --repo <id> [--reuse]` changes a repository's current key ([ADR 0005](adr/0005-key-changes-keep-folders-and-numbers.md)). No reference to a change breaks:

- **Frozen folders.** Change folders keep the key they were created with, so folder paths, links, and merge-request permalinks keep working. `path` in `list` and `show` is the frozen folder.
- **Numbers stay.** The old key's open range closes at the highest number the repository used with it, and a range of the new key opens at the same first number. `demo` with `ABC-0001` and `ABC-0002` gets the ranges `ABC` 1–2 and `XYZ` 1 onward after `key change XYZ --repo demo`, and its next change is `XYZ-0003`. An open range with no change in it is dropped, which releases its key.
- **Former IDs.** A change's ID follows the repository's current key: `XYZ-0001` for the folder `ABC-0001-…`. Its earlier IDs, here `ABC-0001`, are its former IDs, oldest first, in the `former_ids` field of `list` and `show`. Every command that takes a change ID, and every `prerequisites` entry, accepts a former ID and acts on the same change. `logbook prerequisites` records the current IDs.
- **Prerequisites.** After the key change, every `prerequisites` entry in every registered volume that names a renamed change is rewritten to its current ID, with one commit per volume. The rewrite keeps every status, `approved` date, `queued`, and `target-machine`, also on `done` and `abandoned` changes ([rule I of the constitution](../CONSTITUTION.md#i-only-the-change-owner-approves)). A volume that cannot be rewritten or pushed is a warning that names it; its commit is removed, and its old IDs still resolve.
- **Reuse.** Another repository takes a former key only with `--reuse`, on `key add` or `key change`; its numbers start after the highest number ever used with the key, so an old ID never names two changes. A repository takes its own former key back without `--reuse`.

`key change` refuses, and commits nothing, a key that does not match the key pattern or equals the current key, a key that another repository holds as its current key, another repository's former key without `--reuse` (naming the holder), numbers that would overlap another repository's range of the new key, and any queued or claimed change of the repository. Change IDs in document prose, commit history, branch names, and recorded `branch` and `merge-request` values are not rewritten.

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
| `ticket` | spec | Optional external tracker reference, such as `ABC-12345`. Form: uppercase letters or digits starting with a letter, a hyphen, then digits. The Logbook does not contact the tracker. `new --ticket` sets it; `record --ticket` sets, replaces, or removes it until the change is claimed. |
| `remote` | spec | Optional URL of the target repository's remote that the change's branch is pushed to, such as `git@gitlab.example:billing/billing-api.git`. Form: an `https://` URL without user information, an `ssh://` URL without a password, or `<user>@<host>:<path>`, each without a query or fragment. Requires `branch`. |
| `branch` | spec | Optional name of the change's branch on `remote`, such as `feat/NBR-0013-merge-requests`. It must not contain spaces or `..`, start with `-` or `/`, or end with `/` or `.lock`. It may be recorded without `remote`, for a target repository without an `origin` remote. |
| `merge-request` | spec | Optional URL of the change's merge request, such as `https://gitlab.example/billing/billing-api/-/merge_requests/12`. Form: an `https://` URL without user information. Requires `remote`, `branch`, and `merge-request-status`. |
| `merge-request-status` | spec | Status of the merge request: `draft`, `open`, `merged`, or `closed`. Present only with `merge-request`. |
| `harness-type` | spec | Optional harness type of the implementation agent that the change owner chose, such as `pi` or `claude`. Form: a lowercase letter, then lowercase letters, digits, or hyphens, at most 32 characters. The Logbook does not know which harness types exist. |
| `harness-model` | spec | Optional model the harness runs for a delegated change, chosen per harness type. Form: 1–100 characters without whitespace or control characters. `none` is reserved for clearing it with `record`; the Logbook does not know which harness models exist. |
| `review-request` | spec | Optional advisory review request for the merge request. The stored value is `yes`; `record --review-request no` removes the field. |
| `prerequisites` | spec | Optional change IDs that must be done before this change may be delegated or resumed, separated by a comma and a space, for example `NBR-0019, NLI-0005`. Each must be a change in the Logbook, listed once, other than the change itself, and the prerequisites must not form a cycle. |
| `queued` | spec | Optional queue flag. Its only value is `yes`: the change owner queued the change for the Bridge's watcher. |
| `target-machine` | spec | Optional machine name whose watcher alone may delegate a queued change. It uses the machine-name form and is allowed only with `queued: yes`. |
| `claimed-by` | spec | Optional name of the machine that took the change for delegation, such as `laptop-1`. Lowercase letters, digits, dots, and hyphens, starting with a letter or digit, at most 63 characters. |

`remote`, `branch`, `merge-request`, `merge-request-status`, `harness-type`, `harness-model`, and `review-request` are the implementation fields. `record` sets them and keeps every approval. It removes `harness-model` with `--harness-model none`, and removes `review-request` with `--review-request no`. The Logbook checks only their forms and does not contact the Git host or know which harness types or models exist. They are allowed with every specification status and never required. `ticket` is no implementation field, but `record --ticket` sets, replaces, or removes it and keeps every approval while the change is unclaimed; on a claimed change, it refuses ([ADR 0009](adr/0009-a-ticket-is-fixed-once-the-change-is-claimed.md)). A new specification field keeps approval only after [rule I of the constitution](../CONSTITUTION.md#i-only-the-change-owner-approves) lists it; until then, setting it needs a new approval.

`queued`, `claimed-by`, and `target-machine` are the workflow fields. They record workflow state for the Bridge's watcher, not the change's meaning. `prerequisites` is part of the change's meaning. The Logbook records these fields; the Bridge decides when a change is ready and delegates it. Use `logbook queue <change-id> [--machine <name>]`, `unqueue`, `claim`, and `release` to update workflow fields. Use `logbook prerequisites` to update prerequisites.

The repository and the links between the documents come from the folder path, so the documents do not repeat them.

### Sections

| Document | Sections |
| --- | --- |
| `spec.md` | Problem and outcome; Scope (in scope, out of scope); Requirements; Acceptance criteria; Context and constraints; Open questions |
| `plan.md` | Context and evidence (current behavior, approved outcome, applicable instructions, assumptions); Decisions; Approach (affected files or areas, diagram, interfaces and dependencies, data or migration impact, documentation and decisions); Verification; Risks and open points |
| `tasks.md` | Task list; Verification |

Requirements use IDs in the form `R<n>`. Acceptance criteria use IDs in the form `AC<n>` and list the requirements they show in parentheses, such as `(R1)`. Each task has `Covers:`, `Plan:`, `Files:`, and `Check:` lines in that order. The `Covers:` line names the requirement and acceptance criterion IDs; the `Plan:` line names the plan section or affected area and may name `D<n>` IDs; the `Files:` line names paths or globs the task reads or changes, or `None`. After approval, do not renumber `R<n>`, `AC<n>`, or `D<n>` IDs. Leave a gap when an item is removed. `check` never validates these IDs, task lines, links, `Files:` lines, or document sections.

`tasks.md` holds the approved task list only. It does not track implementation progress.

## Statuses

| Document | Statuses |
| --- | --- |
| `spec.md` | `draft` → `approved` → `done` or `abandoned` |
| `plan.md` | `draft` → `approved` |
| `tasks.md` | `draft` → `approved` |

The specification's status is the status of the whole change.

## Lifecycle

A change moves through the statuses of its specification. While it is `approved`, the workflow fields add two states: it can be queued for the Bridge's watcher and claimed by one machine. `done` and `abandoned` are final.

```mermaid
stateDiagram-v2
    [*] --> draft: new
    draft --> approved: approve spec plan, then approve tasks
    state approved {
        [*] --> open
        open --> queued: queue
        queued --> open: unqueue
        open --> claimed: claim
        queued --> claimed: claim
        claimed --> open: release
        claimed --> queued: release (still queued)
    }
    approved --> draft: write without --fix, prerequisites
    approved --> done: done
    draft --> abandoned: abandon
    approved --> abandoned: abandon
    done --> [*]
    abandoned --> [*]
    note right of done
        done and abandoned are final. write without
        --fix, abandon, prerequisites, queue, and
        claim refuse both.
        write --fix, record, and the prerequisite
        rewrite after a key change still work.
    end note
```

Each transition sets or removes these fields:

| Transition | Command | Sets | Removes |
| --- | --- | --- | --- |
| new → `draft` | `new` | `status: draft` in the specification and plan, and `ticket` when given | — |
| `draft` → `approved` | `approve <change-id> spec plan`, then `approve <change-id> tasks` | `status: approved` and today's `approved` date | — |
| open → queued | `queue [--machine <name>]` | `queued: yes`, and `target-machine` with `--machine` | `target-machine` without `--machine` |
| queued → open | `unqueue` (refused while claimed) | — | `queued` and `target-machine` |
| open or queued → claimed | `claim --machine <name>` | `claimed-by`, and `remote` and `branch` when given | — |
| claimed → open or queued | `release` | — | `claimed-by` |
| `approved` → `draft` | `write` without `--fix`, or `prerequisites` | `status: draft` in every approved document and an existing task list; `prerequisites` also sets or removes its field | the `approved` dates, `queued`, and `target-machine` |
| `approved` → `done` | `done` | `status: done` | — (the `approved` date and any claim stay) |
| `draft` or `approved` → `abandoned` | `abandon --reason <one line>` | `status: abandoned` and `reason` | `approved`, `queued`, `target-machine`, and `claimed-by`; the implementation fields stay |

`write --fix` and `record` change no status and keep every date and workflow field, also on a `done` or `abandoned` change. These are refused with the error code `refused` (exit 3) and write nothing:

- `write` without `--fix` on a `done` or `abandoned` change.
- `abandon` on a `done` or `abandoned` change.
- `prerequisites`, `queue`, and `claim` on a `done` or `abandoned` change.

## Flow

1. **Draft the specification and plan together.** Both start as `draft`.
2. **Approve them together.** One approval by the change owner sets both to `approved` with the same `approved` date. The agent records it with `logbook approve <change-id> spec plan`, which commits in the change's volume.
3. **Draft the task list** only after the specification and plan are approved. The change owner approves it separately, recorded with `logbook approve <change-id> tasks`.
4. **Finish the change.** With the `logbook-status` skill, the change owner sets the specification to `done` or `abandoned`. The Bridge's watcher (`bridge watch`) also sets it to `done` once the merge request is merged; `bridge merge-request` does the same once when no watcher runs ([ADR 0007](adr/0007-the-logbook-is-a-boundary-module.md)).

### Changes after approval

Small fixes do not need a new approval. A small fix is a typo, a wording change that keeps the meaning, formatting, or a broken link. `logbook write <change-id> <document> --fix "<what>"` keeps every status and date, and its commit message names the fix, for example `✏️ fix(logbook): typo in NLO-0001 spec`.

Any other change to an approved document needs a new approval. This includes changes to the problem, scope, requirements, acceptance criteria, approach, verification, or tasks. The agent:

1. Stops and asks the change owner. It never changes an approved document's content without the change owner's agreement.
2. After agreement, writes the documents with `logbook write` without `--fix`. Writing to an approved document sets the specification and plan back to `draft` and removes their `approved` dates. An existing task list also goes back to `draft`, and `queued` and `target-machine` are removed, so the watcher never delegates a change on an approval the change owner did not give for this version. After the new approval, the change owner queues it again.
3. Shows the change owner the changes compared with the approved version, using the history of the change's volume.
4. Approves again with `logbook approve` only after the change owner approves.

The implementation fields `remote`, `branch`, `merge-request`, `merge-request-status`, `harness-type`, `harness-model`, and `review-request` do not need a new approval either, in an `approved` or a `done` specification. They record facts about the implementation, not the change's meaning, so adding or updating them keeps the `approved` date ([rule I of the constitution](../CONSTITUTION.md#i-only-the-change-owner-approves)). The workflow fields `queued`, `claimed-by`, and `target-machine` need no new approval either. Nor does `ticket` while no machine has claimed the change; once it is claimed, the ticket is fixed. `queue` and `unqueue` set or remove the queue fields; `claim` and `release` leave `target-machine` unchanged. These commands keep every status and `approved` date.

Prerequisites are part of the change's meaning. `logbook prerequisites` on an approved specification sets the documents back to `draft` like `write` without `--fix`: it removes the `approved` dates, sets an existing task list to `draft`, and removes `queued` and `target-machine`.

One exception: after a key change, `logbook key change` rewrites prerequisites that name a renamed change to its current ID. The ID names the same change, so this keeps every status, `approved` date, and workflow field, also on a `done` or `abandoned` change ([rule I of the constitution](../CONSTITUTION.md#i-only-the-change-owner-approves)).

The Git history of the change's volume keeps every earlier version.

## Finishing a change

A change is `done` once its implementation is merged into the target repository. Two ways set the status:

- The `logbook-status` skill sets a specification to `done` or `abandoned`. It always asks the change owner to confirm first.
- The Bridge's watcher (`bridge watch`) sets an `approved` specification to `done` when its `merge-request-status` is `merged` and the plan and task list are approved. When no watcher runs, the Bridge's `bridge merge-request` command does the same once ([ADR 0007](adr/0007-the-logbook-is-a-boundary-module.md)). A merged merge request of a change with an approved specification, plan, and task list is the change owner's confirmation that the change is done, because the change owner merges it on the host ([rule I of the constitution](../CONSTITUTION.md#i-only-the-change-owner-approves)). Neither asks for extra confirmation.

The statuses have these conditions:

- `done` requires an approved specification, plan, and task list. The `approved` date stays. `logbook done <change-id>` sets it.
- `abandoned` needs an open change, one that is `draft` or `approved`, and requires a `reason`. `logbook abandon <change-id> --reason "<one line>"` sets it, removes the `approved` date, and clears the queue and claim fields `queued`, `target-machine`, and `claimed-by` in the same commit. It keeps the implementation fields. It refuses a `done` or `abandoned` change.

`done` and `abandoned` are final. Only a small fix with `write --fix` may still change their documents, `record` may still set implementation fields, and `key change` may still rewrite their prerequisites to current IDs.

A claim stays after a change is done; it records which machine delegated it. `logbook release <change-id>` removes a claim, for example when a delegation is given up. It keeps `remote`, `branch`, and the merge request fields. Like `done` and `abandon`, agents run it only after the change owner confirms; the `logbook-status` skill covers it.

## The `logbook` service

The `logbook` command, `bin/logbook.js`, is the entry point. It is plain JavaScript and follows the shared [Node check](conventions.md#node-check) before it loads `scripts/logbook.ts`, which runs the code in `src/`. Its commands are the only interface to the change documents ([rule V of the constitution](../CONSTITUTION.md#v-the-logbook-is-reached-only-through-its-commands)). `init` creates or registers a volume; with `--remote`, it makes and pushes an initial commit. `clone` copies and registers an existing remote volume. `volumes` lists the registered volumes. `list`, `show`, `next`, `check`, and `key list` read changes and key records across volumes. `key add`, `key change`, `new`, `write`, `approve`, `done`, `abandon`, `record`, `prerequisites`, `queue`, `unqueue`, `claim`, `release`, and `sync` write changes or sync volumes. Commands that take a change ID find it in any registered volume, by its current or a former ID. Paths in `list --json` and `show --json` are relative to that change's volume. Without registered volumes, `list` and `show` behave as for an empty Logbook, `next` refuses every key because no key record holds it, and `check` gives the setup hint. It uses the Node.js standard library. Run a command with `logbook <command>` from any folder once the command is installed ([README](../README.md#install)). Node runs the TypeScript files directly by stripping their types. The project also uses TypeScript for type checks and the Node.js test runner for tests. Run `npm test` and `npm run typecheck` to verify changes.

The service prints compact text with one line per change by default. `--json` prints JSON for other modules. Each `list` and `show` record has `id`, `former_ids`, `volume`, `key`, `ticket`, `remote`, `branch`, `merge_request`, `merge_request_status`, `harness_type`, `harness_model`, `review_request`, `prerequisites`, `queued`, `claimed_by`, `target_machine`, `repository`, `number`, `slug`, `path`, and `documents`. Document paths are relative to the volume. `id` and `key` follow the repository's current key; `former_ids` lists the change's former IDs, oldest first, or is empty without a key change; `path` is the frozen folder. The text output adds `id=` and `former-ids=` after a frozen folder's path. `ticket`, `remote`, `branch`, `merge_request`, `merge_request_status`, `harness_type`, and `harness_model` come from `spec.md` and are `null` when absent. `review_request` is `true` only when `review-request: yes` is set, and is `false` otherwise. `prerequisites` lists `{ "id": "<change-id>", "status": "<specification status>" }` in the recorded order, with `status` `null` for an ID that no change has, or is an empty list. `queued` is `true` or `false`, `claimed_by` is the claiming machine or `null`, and `target_machine` is the queued target or `null`. The `show` text output names a set harness model and review request. Run `npm run check` to run the TypeScript type check, the tests, and `logbook check`.

`show --json` also returns `remote_location`. It is `null` when the volume is not a Git repository, has no tracked upstream (the remote branch followed by the current branch), or its current commit is not in the upstream state recorded by the last fetch. This check does not fetch beyond the usual read sync. Otherwise, `remote_location` has `remote`, `commit`, and `paths`: `remote` is the volume's tracked remote URL, `commit` is the full hash of its current commit, and `paths` lists the `spec`, `plan`, and `tasks` document paths relative to the volume root. A missing document has a `null` path. HTTP and HTTPS user names and passwords are removed from `remote`; other URL forms stay unchanged. The Logbook does not turn the URL into a web link or contact the host. This `remote` is the volume's remote, while the existing `remote` field in the change record names the target repository's remote from its specification.

`path` and the document paths in `documents` remain in JSON for now. Their values are relative to the change's volume, and they never include the volume's full path.

| Command | Purpose |
| --- | --- |
| `init <name> <path> [--remote <url>]` | Register a volume at `<path>`, creating the folder and a Git repository in it when needed. The path is required. A relative path resolves against the current directory, and the registry stores the absolute path. A volume must not lie inside the Logbook root: `init` refuses the root itself and any path inside it, also through `..` or a symbolic link. With `--remote`, the remote must be empty; `init` sets it as `origin`, makes an initial commit, and pushes with upstream tracking. It refuses a remote that has commits; use `clone`. It also refuses an existing `origin` that points elsewhere. Without `--remote`, `init` works as before. With `--json`, return `name`, the registered volume. |
| `clone <name> <path> --remote <url>` | Clone a remote volume into a missing or empty folder, then register it. The path must be outside the Logbook root. The cloned volume follows the remote's default branch. An empty remote gives an empty volume with an upstream. A non-empty target is a `volume-not-empty` error. With `--json`, return `name`, the registered volume. |
| `volumes` | List volume names, repository and change counts, Git status, and upstream status. It does not show paths. With `--json`, return a list with `name`, `repositories`, `changes`, `is_git_repository`, `has_upstream`, `sync`, and `inside_logbook_root` for each volume: `sync: { state, ahead, behind, last_fetch_seconds_ago }`. The state is `synced`, `ahead`, `behind`, `diverged`, `off`, or `none`; ahead and behind are `null` without an upstream, as is the fetch age when there was no fetch or upstream. `inside_logbook_root` is `true` when the volume's path is the Logbook root or lies inside it, after resolving `..` and symbolic links; the text output then prints `WARNING: volume <name> lies inside the Logbook root; a volume must lie outside it`. Such a volume still works with every command. This uses local data and makes no network call. |
| `list` | List changes. Filters: `--repo`, `--status`, `--volume`. |
| `show <change-id>` | Show a change by its change ID, with each document's status and path. |
| `next <key> [--repo <id> --slug <slug>] [--volume <name>]` | Print the next change ID of a recorded key across all volumes: the highest number used with the key plus 1. With `--repo` and `--slug`, the key must be the repository's current key, and it also prints the volume-relative folder path. It does not create anything. |
| `check` | Validate the Logbook. |
| `show <change-id> --document <spec\|plan\|tasks>` | Print a document's text. With `--json`, return `id`, `volume`, `document`, `frontmatter`, and `body`: the text after the frontmatter is in `body`, and the frontmatter is a separate object. There is no `text` field. A missing document is an error. |
| `key add <key> --repo <id> [--volume <name>] [--reuse]` | Record the key of a repository without a key record; see [Key records](#key-records). `--reuse` takes a former key of another repository. For a new repository, choose `--volume` when more than one volume is registered. With `--json`, return `repository`, `volume`, `key`, `ranges` (each with `key`, `first`, and `last` or `null`), `commit`, and `sync` when it pulled, pushed, or warned. |
| `key change <key> --repo <id> [--reuse]` | Change a repository's current key; see [Key changes and former IDs](#key-changes-and-former-ids). With `--json`, return `repository`, `volume`, `key`, `ranges`, `commit`, `rewritten` (the current IDs of the changes whose prerequisites were rewritten), `warnings` (the volumes that could not be rewritten), and `sync` when it pulled, pushed, or warned. |
| `key list [--repo <id>] [--volume <name>]` | List the key records. With `--json`, return a list with `repository`, `volume`, `key`, and `ranges` for each record, each range with `key`, `first`, and `last` or `null`. A malformed key record is left out; `check` reports it. |
| `new <key> --repo <id> --slug <slug> --title <title> [--ticket <ID>] [--volume <name>]` | Create the next change in its repository's volume. The repository needs a key record whose current key is `<key>`; run `key add` first. It creates `spec.md` and `plan.md` as `draft`. It never creates `tasks.md`. It refuses a title that names a change in another volume with `invalid-document`, and creates no folder and uses no number; see [Cross-volume references](#cross-volume-references). |
| `write <change-id> <spec\|plan\|tasks> [--fix <what>]` | Replace a document's body with standard input: everything after the frontmatter, starting with the title heading. See [Changes after approval](#changes-after-approval). Without `--fix`, it refuses a `done` or `abandoned` change. On an open change, it refuses a body that names a change in another volume with `invalid-document`; see [Cross-volume references](#cross-volume-references). Writing `tasks` creates `tasks.md` once the specification and plan are approved. With `--json`, return `id`, `volume`, `documents`, `statuses`, `commit`, `warnings`, and `sync` when it pulled, pushed, or warned; see [Task list warnings](#task-list-warnings). |
| `approve <change-id> spec plan` or `approve <change-id> tasks` | Set the documents to `approved` with today's date. Running it states that the change owner approved; the command cannot check that. |
| `done <change-id>` | Set the specification to `done`. See [Finishing a change](#finishing-a-change). |
| `abandon <change-id> --reason <one line>` | Set the specification of an open change to `abandoned` with the reason, and clear its queue and claim. It refuses a `done` or `abandoned` change. See [Finishing a change](#finishing-a-change). |
| `record <change-id> [--remote <url>] [--branch <name>] [--merge-request <url>] [--merge-request-status <status>] [--harness-type <name>] [--harness-model <id>] [--review-request <yes|no>] [--ticket <ID\|none>]` | Set implementation fields and the ticket in `spec.md` in one commit. The status and `approved` date stay, also in a `done` specification. `--harness-model none` removes the model; `--review-request no` removes the request. The model must be one token of 1–100 non-whitespace, non-control characters; `none` is reserved. The review request accepts only `yes` or `no`. `--ticket` sets or replaces the ticket in the form `new --ticket` accepts; `--ticket none` removes it. On a claimed change, `--ticket` refuses with `refused`, names the claiming machine, and changes nothing, also with other options. |
| `prerequisites <change-id> [<change-id>...]` | Replace the prerequisites; without IDs, remove the field. An approved change goes back to `draft` and loses `queued` and `target-machine`. It refuses a `done` or `abandoned` change and a list that fails the checks, such as a change in another volume. |
| `queue <change-id> [--machine <name>]` | Set `queued: yes`. `--machine` also sets `target-machine`; without it, remove any target. It needs an approved specification, plan, and task list and refuses a `done` or `abandoned` change. On a claimed change, it refuses a target change. |
| `unqueue <change-id>` | Remove `queued` and `target-machine`. It refuses while the change is claimed. |
| `claim <change-id> --machine <name> [--remote <url>] [--branch <name>]` | Set `claimed-by`, and `remote` and `branch` when given, in one commit. `--branch` may come without `--remote`; `--remote` needs `--branch`. It needs an approved specification, plan, and task list, but not the queue flag. It does not compare the claiming machine with `target-machine`. It refuses a `done` or `abandoned` change, a change another machine claimed, and a different `remote` or `branch` for the same machine. The same claim again changes nothing and succeeds. See [Claims](#claims). |
| `release <change-id>` | Remove `claimed-by` and keep `remote`, `branch`, and the merge request fields. It refuses a change that is not claimed. Run it only after the change owner confirms. |
| `sync` | Pull and push each volume now. It reports each volume and warns when one cannot be reached. With `--json`, return `volumes`, a list with `volume`, `outcome`, `pulled`, and `pushed` for each volume, and `warnings`, the volumes that failed and why. |
| `describe` | Describe the module, its error codes, and its commands. See [The `describe` format](#the-describe-format). |
| `--version` | Print `logbook <version>`; with `--json`, print `{"module": "logbook", "version": "<version>"}`. |

`show` accepts a current or former change ID in the form `<KEY>-<NNNN>`. `next` accepts a valid repository key. `--repo` and `--slug` must be lowercase kebab-case and are given together or not at all:

```console
$ logbook next NLO --repo nautilus-logbook --slug example --volume work
NLO-0005 work:nautilus-logbook/NLO-0005-example
$ logbook --json next NLO --repo nautilus-logbook --slug example --volume work
{"key":"NLO","next":"NLO-0005","volume":"work","path":"nautilus-logbook/NLO-0005-example"}
```

`check` reports these errors and exits with code 3. Its report stays its output: text lines or `{"ok": false, "errors", "warnings"}`, not an error object.

- Change folder names that do not match `<KEY>-<NNNN>-<slug>`, change IDs used by more than one folder, and change numbers below `0001`.
- A repository folder without a key record, a malformed key record, a key with overlapping key ranges in two repositories, and a change folder whose key and number fall outside its repository's key ranges. A frozen folder passes when a range of its own key, current or former, holds its number.
- A change ID, current or former, that resolves to more than one change through the key ranges.
- A `ticket` value outside the form `^[A-Z][A-Z0-9]*-[0-9]+$`, or a `ticket` field in `plan.md` or `tasks.md`.
- An implementation field in `plan.md` or `tasks.md`.
- `remote` without `branch`, `merge-request` without `remote` or `branch`, `merge-request` without `merge-request-status`, or `merge-request-status` without `merge-request`. A `branch` without `remote` is valid.
- A `merge-request-status` other than `draft`, `open`, `merged`, or `closed`.
- A `remote` that is not an `https://` URL without user information, an `ssh://` URL without a password, or `<user>@<host>:<path>`, or a `remote` with a query or fragment. This keeps passwords and tokens out of the Logbook's remotes.
- A `merge-request` that is not an `https://` URL without user information.
- A `branch` that contains spaces or `..`, starts with `-` or `/`, or ends with `/` or `.lock`.
- A `harness-type` that is not a lowercase letter followed by lowercase letters, digits, or hyphens, with at most 32 characters.
- A `harness-model` that is not one token of 1–100 non-whitespace, non-control characters, or the reserved value `none`; a `review-request` other than `yes`.
- A `prerequisites` entry that is not a change ID of the form `<KEY>-<NNNN>`, an ID listed twice, the change's own ID, two IDs that name the same change, or an ID that no change in the Logbook has. Former IDs resolve to their changes.
- Prerequisites that form a cycle, where a change needs itself through other changes, also when the cycle exists only through former IDs. The error names the changes in the cycle, for example `prerequisites form a cycle: NBR-0001 -> NBR-0002 -> NBR-0001`.
- A cross-volume reference in an open change, one whose specification is `draft` or `approved`: a current or former change ID in a document body, code blocks included, or in `prerequisites` that resolves to a change in another registered volume. The error names the document and `body` or `field prerequisites`, the change's current ID, the ID as written when it differs, and the other volume. Done and abandoned changes are not checked; see [Cross-volume references](#cross-volume-references).
- A `queued` value other than `yes`, a `claimed-by` or `target-machine` value that is not a machine name, or a `target-machine` without `queued: yes`.
- A `prerequisites`, `queued`, `claimed-by`, or `target-machine` field in `plan.md` or `tasks.md`.
- Repository folder names that are not lowercase kebab-case.
- Change folders outside registered volumes. The error names the folder and says to move it into a volume. Dot folders and tool folders such as `brand`, `docs`, `local`, `node_modules`, `scripts`, `templates`, and `tests` are not scanned.
- Files in a change folder other than `spec.md`, `plan.md`, and `tasks.md`, and a missing `spec.md` or `plan.md`.
- Missing or invalid frontmatter, invalid statuses, and `approved` or `reason` fields that do not match the status.
- A specification and plan whose approval states differ.
- An approved task list without an approved specification and plan. A `draft` task list is allowed, because a change after approval sets every document back to `draft`.
- A `done` specification without an approved task list.

`check` also reports these warnings. With warnings only, it passes and exits with code 0. Text output prints `WARNING:` lines, and `--json` lists them in `warnings`.

- No volume is registered. The warning names `logbook init <name> <path>`. So `npm run check` passes with only this warning on a fresh clone.
- A registered volume is missing or is not a Git repository. The warning names the volume.

### Cross-volume references

A change refers to no change in another volume: an open change's document bodies and prerequisites must not name, by a current or former ID, a change in another registered volume (ADR 0010). Volumes are separate records with their own remotes and audiences, so a reference would leak one volume's content into another and break on a machine without the other volume. A text that has the form `<KEY>-<NNNN>` counts on word boundaries anywhere in a body, code blocks included, when it resolves to a change; a text that resolves to no change, such as a ticket ID, does not count. `check` reports each reference of an open change. `new`, `write`, and `prerequisites` refuse a write that adds one with `invalid-document` and change nothing. Done and abandoned changes are exempt, so a small fix with `write --fix` and a prerequisite rewrite after a key change still work. A reference that a change already held counts as there before, so a key change that renames the referenced ID is not refused. Only registered volumes are known: a reference to a change in a volume that is not registered on the machine is not found.

Agents create change folders with `logbook new` and change documents only with the write commands, never by editing files or running Git in a volume. The only exceptions are [Resolving a diverged volume](#resolving-a-diverged-volume) and [Moving a repository to another volume](#moving-a-repository-to-another-volume), which only the change owner runs.

### Task list warnings

Writing `tasks` also warns about each task that is too long or repeats the plan. A task is a list item whose bold text starts with `T` and a number, such as `**T1 — …**` or `**T01** — …`, with its sub-bullets and continuation lines up to the next task or heading.

- A task longer than 800 characters: the warning names the task ID, its length, and the limit.
- A task with a passage of 20 or more consecutive words that also appears word for word in the change's plan: the warning names the task ID and the start of the first repeated passage. Words are split on whitespace and compared exactly.

The warnings never block or change a write: documents, statuses, approval dates, the commit, and the exit code stay as they would be without them, also with `--fix`. With `--json`, they are the `warnings` array of strings of the result, empty when there are none; text output prints each as a `WARNING:` line on standard error. These warnings are separate from `check`, which never validates task lines; its output does not change. Writes of a specification or plan return an empty `warnings` array.

### Errors and exit codes

The error object, the categories and exit codes, and the shared codes follow the [shared command-line contract](conventions.md#errors-and-exit-codes). The Logbook's own codes, with the shared ones it uses:

| Code | Category | Exit | When | `details` |
| --- | --- | --- | --- | --- |
| `usage` | usage | 1 | An unknown command, a missing or invalid argument or option. | — |
| `not-found` | not found | 2 | A missing document, or no volume is registered. | — |
| `change-not-found` | not found | 2 | No change has the change ID. | `change_id` |
| `volume-not-found` | not found | 2 | No volume with the name is registered. | `volume` |
| `volume-not-empty` | refused | 3 | The clone target folder contains files. | — |
| `remote-has-commits` | refused | 3 | The remote already has commits; use `logbook clone`. | — |
| `remote-mismatch` | refused | 3 | The existing volume's `origin` points to another remote. | — |
| `refused` | refused | 3 | A rule of the Logbook refuses the command, for example a `done` change or uncommitted edits. | — |
| `claim-held` | refused | 3 | A machine holds the claim, or the same machine claimed it with another `remote` or `branch`. | `change_id`, `claimed_by`, `machine`, and for the second case `remote` and `branch` |
| `claim-raced` | refused | 3 | The remote changed the claim while the claim was pushed. | `change_id`, `machine` |
| `push-rejected` | refused | 3 | The remote rejected the push again after one rebase. | `volume` |
| `invalid-document` | refused | 3 | A write would add `check` errors, such as a cross-volume reference; nothing was changed. | `change_id`, `volume`, `errors` |
| `approval-order` | refused | 3 | A document must be approved first, for example a task list before the specification and plan. | `change_id`, `documents` |
| `external` | external | 4 | Git, a file, or the volume registry failed. | — |
| `remote-unreachable` | external | 4 | The remote of a volume cannot be reached where the command needs it, as for `claim`. | `volume` |
| `unsupported-runtime` | external | 4 | The running Node is below `engines` in `package.json`. | `required`, `running` |

When `claim` removes its own commit after a failed push, the error keeps the code and `details` of the failure and its message starts with `no claim was made:`. A write that committed but could not push keeps them too.

### The `describe` format

`logbook describe --json` follows the [shared `describe` format](conventions.md#the-describe-format), with `logbook` as `module`; the [global options](conventions.md#global-options) `--json`, `--help`, and `--version` are as the conventions set.

### Versions

The version in `package.json` is the version of this contract. [CONTRIBUTING.md](../CONTRIBUTING.md#versions) states when it changes and the tag step after the merge.

### Write commands

Each write command prints one line by default. With `--json`, a write command on a change returns `id`, `volume`, the `documents` it changed, the new `statuses` of the change's documents, the `commit`, and a `sync` object when it pulled, pushed, or warned. Failures use the [error codes](#errors-and-exit-codes).

- **Commits.** Each write command stages and commits only the documents or the key record it changed in the volume that holds the change or repository. Writing identical text or recording unchanged values makes no commit.

  | Command | Commit message |
  | --- | --- |
  | `key add` | `🔧 chore(logbook): record key <KEY> for <repository-id>` |
  | `key change` | `🔧 chore(logbook): change key <OLD> to <NEW> for <repository-id>`, then in each volume with renamed prerequisites `📝 docs(logbook): rewrite prerequisites for <OLD> → <NEW>` |
  | `new` | `📝 docs(logbook): draft <change-id> spec and plan` |
  | `write` | `📝 docs(logbook): draft <change-id> <document>` |
  | `write --fix` | `✏️ fix(logbook): <what> in <change-id> <document>` |
  | `approve` | `📝 docs(logbook): approve <change-id> spec and plan` or `📝 docs(logbook): approve <change-id> tasks` |
  | `done` | `✅ chore(logbook): mark <change-id> done` |
  | `abandon` | `🚫 chore(logbook): abandon <change-id>` |
  | `record` | `🔗 chore(logbook): record <change-id> branch` when only `remote`, `branch`, or `harness-type` change, otherwise `🔗 chore(logbook): record <change-id> merge request`; when only the ticket changes, `🔗 chore(logbook): record ticket <ticket> for <change-id>` or `🔗 chore(logbook): remove ticket from <change-id>`; when the ticket changes with other fields, the message ends with ` and ticket <ticket>` or ` and remove ticket` |
  | `prerequisites` | `📝 docs(logbook): set <change-id> prerequisites` |
  | `queue` | `🔧 chore(logbook): queue <change-id> [for <machine>]` |
  | `unqueue` | `🔧 chore(logbook): unqueue <change-id>` |
  | `claim` | `🔧 chore(logbook): claim <change-id> on <machine>` |
  | `release` | `🔧 chore(logbook): release <change-id> claim` |

- **Checks.** A write command runs the validation of `logbook check` on the result. When the write adds an error, it restores every file it touched, makes no commit, and fails with `invalid-document`, which lists the added errors in `details.errors`. Errors the Logbook already had do not count.
- **Uncommitted edits.** A write command refuses to change a document that has uncommitted edits in its volume.
- **Git.** Each registered volume is its own Git repository. A write command needs the Git repository of the change's volume.
- **Lock.** Write and sync commands hold a lock in the volume they use. A second command waits up to 10 seconds, then stops with an error that names the volume. A lock left by a process that no longer runs is removed.

### Syncing with the remote

The Logbook syncs each registered volume with its own remote when that volume has an upstream. It acts only when a command runs.

- **On write.** A write command pulls and pushes only the volume that holds its change. A pull only fast-forwards. When local commits and the remote have diverged, the command rebases the local commits onto the remote once and runs the check. A conflicting rebase is aborted and the command stops; a failed check, for example two changes with the same ID across volumes, stops it too. A rejected push is rebased once, checked, and pushed again. The Logbook never force-pushes.
- **On read.** `list`, `show`, `next`, and `check` sync a volume only when it has an upstream, syncing is on, and its last fetch is older than the interval. The interval applies separately to every volume. A read fast-forwards a volume that is behind. If the branch has diverged, it rebases the local commits, runs the Logbook check, and pushes them. It never force-pushes. A dirty volume may fast-forward, but a read does not rebase or push it. A held lock skips sync without a warning. A conflict or other sync failure warns with the volume name and reason, leaves the local state for the read, and does not stop reads of other volumes.
- **`sync`.** `logbook sync` pulls and pushes each registered volume. It reports each volume. If a volume cannot be reached, it warns and continues with the other volumes.
- **Unreachable remote on write.** A write command warns and commits locally. A later write or `logbook sync` pushes the commit in that volume.
- **No prompts.** Git runs with `GIT_TERMINAL_PROMPT=0` and, when `GIT_SSH_COMMAND` is not set, `ssh -o BatchMode=yes`. A fetch or push stops after 60 seconds.
- **Interval.** `NAUTILUS_LOGBOOK_SYNC_INTERVAL` sets the read interval in seconds; the default is 30. `0` pulls on every read, and `off` turns syncing off for every command. An invalid value, such as `abc`, is a `usage` error: the command fails with exit code 1.
- **No remote.** Without a remote or upstream, every command works locally and prints nothing about syncing.

Warnings go to standard error in text output. `check --json` adds them to its `warnings`.

#### Resolving a diverged volume

A volume diverges when its local commits and its remote both have commits the other lacks. The Logbook rebases once by itself. When that rebase conflicts, it aborts the rebase and leaves the volume as it was: a write command stops, and a read or `logbook sync` warns with the volume name and the reason. The Logbook does not resolve the conflict.

This recipe and [Moving a repository to another volume](#moving-a-repository-to-another-volume) are the only exceptions to "no Git in a volume". Only the change owner runs them, never an agent. Agents stop and name the volume and the warning to the change owner.

1. Find the volume's path in the volume registry. Make sure no `logbook` command is running.
2. Run `git -C <volume> status`. If a rebase is still in progress, run `git -C <volume> rebase --abort`.
3. Run `git -C <volume> fetch`, then `git -C <volume> log --oneline --left-right HEAD...@{upstream}` to see the local commits (`<`) and the remote commits (`>`).
4. Run `git -C <volume> rebase @{upstream}`. For each conflicting document, keep the text both sides meant, run `git -C <volume> add <document>`, and run `git -C <volume> rebase --continue`. To give up instead, run `git -C <volume> rebase --abort`.
5. Run `logbook check`. It must pass.
6. Run `logbook sync` to push the rebased commits. Never force-push.

If the resolved text changes the meaning of an approved document, the change owner sets it back to draft with `logbook write` without `--fix` and approves it again.

#### Moving a repository to another volume

A change cannot move between volumes ([ADR 0002](adr/0002-changes-live-in-independent-volumes.md)). All changes of one target repository live in one volume, and `logbook new --volume <name>` refuses a repository that already has a folder in another volume. No command moves a change or a repository.

When a repository was registered in the wrong volume, the change owner abandons its changes and creates them again in the right volume. Abandoning alone is not enough: the abandoned change keeps the repository folder in the wrong volume. Only the change owner runs these steps, never an agent:

1. Save the text of each document to keep with `logbook show <change-id> --document <spec|plan|tasks>`.
2. Abandon each open change of the repository with `logbook abandon <change-id> --reason "registered in the wrong volume"`.
3. Make sure no `logbook` command is running. Remove the repository folder, with its key record, from the wrong volume with `git -C <volume> rm -r <repository-id>`, then `git -C <volume> commit -m "🔧 chore(logbook): move <repository-id> to <right-volume>"`. The volume's history keeps the removed changes.
4. Run `logbook sync`, then `logbook check`. It must pass.
5. Record the key in the right volume with `logbook key add <KEY> --repo <repository-id> --volume <right-volume>`.
6. Create each change again with `logbook new <KEY> --repo <repository-id> --slug <slug> --title "<title>" --volume <right-volume>`, write its documents with `logbook write`, and approve them again with the change owner. The new change may get a different change ID.

#### Claims

A claim keeps two machines from delegating the same change. The claiming machine does not have to match `target-machine`. A claim counts only once it is pushed to the remote of the change's volume, so `claim` syncs more strictly than the other write commands:

- **With an upstream.** `claim` pulls first and fails with `remote-unreachable` when the remote cannot be reached, so it sees another machine's claim before it writes. After it commits, it pushes. When the push fails for any reason, such as a rejected push whose rebase conflicts, an unreachable remote, or a timeout, it removes its own commit, leaves `spec.md` as it was, and exits with an error that starts with `no claim was made:` and keeps the failure's code, such as `push-rejected` or `remote-unreachable`. A rejected push that rebases cleanly is checked again, including the claim's own rules, since the other commits may have changed the change, and then pushed again; when those rules now give another result, it fails with `claim-raced`. Another machine's claim fails with `claim-held`.
- **Without an upstream.** The local commit is the claim.
- **Syncing off with an upstream.** With `NAUTILUS_LOGBOOK_SYNC_INTERVAL=off`, `claim` refuses, because no other machine could see the claim.

`release`, like the other write commands, warns and commits locally when the remote cannot be reached.

## Code structure

The Logbook uses lean hexagonal architecture ([ADR 0001](adr/0001-hexagonal-architecture.md)). [Rule VI of the constitution](../CONSTITUTION.md#vi-the-core-does-no-io) sets the dependency rule, and `tests/architecture.test.ts` enforces it.

- **Core:** `src/domain/` holds the Logbook rules: names, documents, statuses, fields, frontmatter, change records, key records, next change IDs, the validation of `check`, splitting and joining documents, the edits of each write command, the commit messages, and the error codes in `src/domain/errors.ts`. `src/commands/` holds one use case per command, the shared write flow, and the sync rules. Each use case returns data and an exit status. The use cases get today's date, the sync setting, and standard input as values.
- **Ports:** `src/commands/ports.ts` defines the `VolumeRegistry`, `ChangeStore`, and `ChangesGit` ports. `VolumeRegistry` reads and writes the volume registry in the config folder. Each `ChangeStore` loads one volume and the Logbook root, reads templates, writes documents and key records, and restores them. Each `ChangesGit` runs Git and holds a lock for one volume.
- **Adapters:** `src/adapters/file-store.ts` implements the change store on the file system. `src/adapters/git-cli.ts` implements `ChangesGit` with the `git` command. `src/adapters/volume-registry.ts` implements `VolumeRegistry` on the registry file in the config folder, with the one-time copy of the old registry. `src/adapters/missing-file.ts` tells a missing file from other file-system errors, which the adapters rethrow. `src/adapters/cli.ts` holds the command table that the parser, the help text, and `describe` read; it reads standard input and the sync setting, and renders text, JSON, and errors with their exit codes.
- **Composition root:** `scripts/logbook.ts` wires the adapters to the use cases and reads the version from `package.json`. `bin/logbook.js` checks the Node version and then runs it.

Use-case tests use the in-memory store and the fake Git port in `tests/fakes/`. Each port's contract suite in `tests/contracts/` runs against its fake and its real adapter, so a fake cannot drift from the adapter it stands in for. `tests/git-cli.test.ts`, `tests/commands-cli.test.ts`, and the claim tests in `tests/sync.test.ts` run the real adapters against a local bare repository as the remote. `tests/golden.test.ts` compares the output of every command with the recorded files in `tests/golden/`.

## Git

The Logbook is a Git repository with a remote that holds the tool: scripts, templates, docs, and skills.

### Volumes

Change documents live in one of any number of registered volumes. Each volume is an independent Git repository with its own history and optional remote. The change owner chooses the name and remote. All changes of one target repository stay in the same volume. There is no default volume ([rule II of the constitution](../CONSTITUTION.md#ii-change-documents-live-only-in-volumes)).

Register a volume with a name and a path. The path below is an example; choose any folder outside the Logbook root:

```bash
logbook init work ~/logbook/example
logbook volumes
```

`init` always needs the path. A relative path resolves against the current directory, and the registry stores the absolute path. A volume must not lie inside the Logbook root: `init` refuses the root itself and any path inside it, also through `..` or a symbolic link. `init` creates the folder and a Git repository in it when needed, or registers an existing Git repository or a clone. The commands do not show volume paths. Use `logbook sync` to sync every registered volume. Do not commit change documents with Git yourself; write commands commit in the change's volume. The only exceptions are [Resolving a diverged volume](#resolving-a-diverged-volume) and [Moving a repository to another volume](#moving-a-repository-to-another-volume), run by the change owner. A change cannot move between volumes; see the second recipe.
## Not in version 1

- Beads or any other task tracking.
- Implementation progress in `tasks.md`.
- Storing ADRs.

## Open points

None.
