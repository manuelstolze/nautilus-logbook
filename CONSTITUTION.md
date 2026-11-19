<!--
Sync Impact Report

4.0.1 (2026-11-19)
- Version: 4.0.0 → 4.0.1
- Changed rules: V drops the sentence that the Bridge still writes in
  `changes/` directly, which is no longer true, and the reference to that
  switch. The rule's meaning stays the same (NLO-0016).
- Affected guidance: none.
- Open follow-up: the Logbook change that removes the document paths from
  `list --json` and `show --json`.

4.0.0 (2026-11-18)
- Version: 3.4.0 → 4.0.0
- Changed rules: II now places change documents in named, independent volumes
  and keeps one target repository's changes together. IV assigns sync to each
  volume.
- Affected guidance: README.md, docs/structure.md, GLOSSARY.md, ADR 0002,
  the migration guide, and the logbook-status skill.
- Open follow-up: the Bridge change adapts to volume selection and the new
  `check` warnings.

3.4.0 (2026-11-18)
- Version: 3.3.0 → 3.4.0
- Changed rules: I adds `harness-type`, the harness type of the implementation
  agent that the change owner chose, to the implementation fields in `spec.md`
  that need no new approval (NLO-0012). III adds harness types and machine names
  to the values whose form the checks validate, and states that the Logbook does
  not know which harness types exist.
- Affected guidance: docs/structure.md and the logbook-status skill.
- Open follow-up: the Bridge change that uses the field (nautilus-bridge
  NBR-0025).

3.3.0 (2026-11-18)
- Version: 3.2.0 → 3.3.0
- Changed rules: I names the queue flag `queued` and the claim `claimed-by` in
  `spec.md`, alongside the implementation fields, as workflow state that needs no
  new approval. It also makes a merged merge request of a change with an approved
  specification, plan, and task list the change owner's confirmation that the
  change is done (nautilus-bridge ADR 0010). IV adds recording prerequisites, the
  queue flag, and claims.
- Affected guidance: docs/structure.md, README.md, and the logbook-status skill.
- Open follow-up: the Bridge changes that use the fields: delegation that stops on
  unfinished prerequisites, the merge request watcher, and queued delegation with
  the claim. The list of checks in CONTRIBUTING.md does not name the new fields yet.

3.2.0 (2026-11-13)
- Version: 3.1.0 → 3.2.0
- Changed rules: new rule VI. The Logbook uses lean hexagonal architecture: the core
  in `src/domain/` and `src/commands/` does no I/O, files and Git are reached only
  through ports, and a test enforces the rule (ADR 0001).
- Affected guidance: docs/structure.md and CONTRIBUTING.md.
- Open follow-up: plan NLO-0007 again on the new layout, and the Bridge.

3.1.0 (2026-11-12)
- Version: 3.0.0 → 3.1.0
- Changed rules: V. The temporary exceptions no longer end when each command lands.
  The Bridge's direct writes end when the Bridge switches to the commands, and the
  document paths in `list --json` and `show --json` end with a later Logbook change
  after that switch.
- Affected guidance: none.
- Open follow-up: the Logbook change that adds the commands, the Bridge change that
  uses them, and the Logbook change that removes the paths.

3.0.0 (2026-11-12)
- Version: 2.0.0 → 3.0.0
- Changed rules: III no longer forbids contacting a Git host; it is about other
  modules, and syncing the Logbook's own `changes/` is not one. IV adds committing in
  `changes/` and keeping it in sync with its remote. New rule V: other modules reach
  the Logbook's data only through its commands, with no store paths in its output
  (nautilus-bridge ADR 0006).
- Affected guidance: none yet. The README and docs/structure.md describe the current
  commands and change with the follow-up.
- Open follow-up: a change that adds commands to create changes, read and write
  document text, approve, set statuses and implementation fields, commit, and
  `logbook sync`, and removes document paths from `list --json` and `show --json`.

2.0.0 (2026-11-12)
- Version: 1.1.0 → 2.0.0
- Changed rules: rule II no longer requires `changes/` to be local without a
  remote. `changes/` is its own Git repository that the change owner chooses: a
  local one or a clone of any remote. The Logbook names no repository.
- Affected guidance: README.md, CONTRIBUTING.md, docs/structure.md, the
  logbook-status skill, and the setup hint in the `check` warnings.
- Open follow-up: none.

1.1.0 (2026-11-12)
- Version: 1.0.1 → 1.1.0
- Changed rules: rule I exempts the implementation fields `remote`, `branch`,
  `merge-request`, and `merge-request-status` in `spec.md` from a new approval and keeps
  the `approved` date. Rule III adds form-only checks of remotes, branches, and merge
  requests, and never contacts a Git host.
- Affected guidance: none in this change.
- Open follow-up: NLO-0006 adds the fields. It updates docs/structure.md, which repeats the
  small-fix list, and should update the list of checks in CONTRIBUTING.md.

1.0.1 (2026-11-12)
- Version: 1.0.0 → 1.0.1
- Changed rules: none.
- Correction: the 1.0.0 follow-up said autonomy will relax rule I. The change
  owner keeps approving, so autonomy leaves this constitution unchanged.
- Affected guidance: none.
- Open follow-up: none.

1.0.0 (2026-11-12)
- Version: unversioned → 1.0.0
- Changed rules: added rules I to IV. They move existing rules here from README.md and
  CONTRIBUTING.md without changing their meaning.
- Affected guidance: README.md, CONTRIBUTING.md.
- Open follow-up: the goal of an autonomous workflow will relax rule I. See the limitations in
  the nautilus-bridge overview.
-->

# nautilus-logbook Constitution

Version 4.0.1

These are the mandatory rules for the Logbook. They bind every change to this repository and every agent that runs its skills. Other guidance in this repository links to these rules instead of repeating them. Conventions, such as branch names, commit messages, and checks, are in [CONTRIBUTING.md](CONTRIBUTING.md).

## Rules

### I. Only the change owner approves

Agents draft and edit change documents, but never set `approved` without the change owner's explicit approval. A change is set to done or abandoned only after the change owner confirms it. A merged merge request of a change with an approved specification, plan, and task list is the change owner's confirmation that the change is done: the change owner merges it on the host (nautilus-bridge ADR 0010).

Small fixes to approved documents do not need a new approval: typos, wording that keeps the meaning, formatting, and broken links. The commit message names the fix. The implementation fields in `spec.md` do not need a new approval either: `remote`, `branch`, `merge-request`, `merge-request-status`, and `harness-type`. They record facts about the implementation, not the change's meaning, so adding or updating them keeps the `approved` date. The queue flag `queued` and the claim `claimed-by` in `spec.md` do not need a new approval either. They record workflow state, not the change's meaning, so setting or removing them keeps the `approved` date. Any other change sets the documents back to `draft` and needs a new approval.

### II. Change documents live only in volumes.

Change documents live in a volume at `<repository-id>/<KEY>-<NNNN>-<slug>/`. A volume is its own Git repository that the Logbook ignores, registered by name on each machine; the change owner chooses its remote, if any. All changes of one target repository live in one volume. Change documents are committed there, never in the Logbook. A change folder holds only `spec.md`, `plan.md`, and `tasks.md` (ADR 0002).

### III. The Logbook knows no other module

The Logbook keeps only its own data. It calls no other module and reads no other module's files. Its checks validate only the form of repository IDs, change IDs, tickets, remotes, branches, merge requests, harness types, and machine names. It does not know which harness types exist, and it never contacts a ticket tracker (nautilus-bridge ADR 0002 and ADR 0003).

### IV. The Logbook stays within its responsibilities

The Logbook is responsible for:

- Storing specifications, plans, and task lists, one folder per change.
- Defining their layout, templates, and statuses.
- Recording each document's status and approval.
- Recording each change's prerequisites, the queue flag, and claims.
- Checking that the documents follow the format and approval order.
- Setting a change to done or abandoned after the change owner confirms.
- Committing in each volume and keeping it in sync with its remote.

The Logbook is not responsible for:

- The process of writing, approving, and implementing changes. That belongs in `nautilus-bridge`.
- Architecture decision records. They live in each repository's own `docs/adr/`.
- Lasting knowledge, such as how-tos or spike results. That belongs in `nautilus-library`.

Work that belongs to another module goes to that module.

### V. The Logbook is reached only through its commands

Other modules reach the Logbook's data only through its commands, with text in and out: arguments, standard input, and `--json`. Its output carries content, never a path into its own store. Paths to the change owner's repositories are data, not store paths (nautilus-bridge ADR 0006).

Its commands cover creating changes, reading and writing document text, approvals, statuses, and implementation fields. `list --json` and `show --json` keep returning document paths until a later Logbook change removes them.

### VI. The core does no I/O

The Logbook uses lean hexagonal architecture (ADR 0001). The core, in `src/domain/` and `src/commands/`, imports only other core files and does not use `console` or `process`. Files and Git are reached only through ports that the core defines, implemented by adapters in `src/adapters/`. The CLI adapter renders the data that use cases return; the core never writes output. Add a port only at a real boundary. `scripts/logbook.ts` wires the adapters to the commands. A test enforces this rule.

## Governance

- This file is the only source of the Logbook's mandatory rules. Other documents and skills link to a rule instead of copying it.
- A rule that comes from an architecture decision names its ADR. The ADR keeps the reasons and the rejected options.
- Change these rules only through the `update-constitution` skill and with the repository owner's explicit approval. That skill sets the version and adds a Sync Impact Report at the top of this file.
