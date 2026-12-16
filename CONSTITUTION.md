<!--
Sync Impact Report

4.10.0 (2026-12-16)
- Version: 4.9.0 → 4.10.0
- Changed rules: III adds that the checks refuse a reference from an open
  change to a change in another registered volume, by a current or former
  change ID in a document body or in the prerequisites; done and abandoned
  changes are exempt, and the Logbook still calls no other module
  (ADR 0010). IV adds the same responsibility. No other rule changes.
  Module-owner approval came through the change owner's approval of the
  NLO-0047 specification.
- Affected guidance: docs/constitution-history.md, docs/adr/README.md,
  ADR 0010, GLOSSARY.md, README.md, and docs/structure.md.
- Open follow-up: the Bridge skills that write change documents check for
  cross-volume references before they call the Logbook, in a Bridge
  change (open).
-->

# nautilus-logbook Constitution

Version 4.10.0

These are the mandatory rules for the Logbook. They bind every change to this repository and every agent that runs its skills. Other guidance in this repository links to these rules instead of repeating them. Other conventions, such as branch names, commit messages, and checks, are in [CONTRIBUTING.md](CONTRIBUTING.md). The shared skill layout and command-line contract are in the shared conventions that [rule VII](#vii-every-change-follows-the-shared-conventions) binds every change to.

## Rules

### I. Only the change owner approves

Agents draft and edit change documents, but never set `approved` without the change owner's explicit approval. A change is set to done or abandoned only after the change owner confirms it. A merged merge request of a change with an approved specification, plan, and task list is the change owner's confirmation that the change is done: the change owner merges it on the host (ADR 0007).

Small fixes to approved documents do not need a new approval: typos, wording that keeps the meaning, formatting, and broken links. The commit message names the fix. The implementation fields in `spec.md` do not need a new approval either: `remote`, `branch`, `merge-request`, `merge-request-status`, `harness-type`, `harness-model`, and `review-request`. They record facts about the implementation, not the change's meaning, so adding or updating them keeps the `approved` date. The workflow fields `queued`, `claimed-by`, and `target-machine` in `spec.md` do not need a new approval either. They record workflow state, not the change's meaning, so setting or removing them keeps the `approved` date. The `ticket` in `spec.md` does not need a new approval either while no machine has claimed the change: it refers to the change in a ticket tracker, not to its meaning, so setting, replacing, or removing it keeps the `approved` date. Once the change is claimed, its ticket is fixed, because the implementation's branch and commits already use it (ADR 0009). Any other change sets the documents back to `draft` and needs a new approval.

After a repository's key changes, rewriting a prerequisite to the same change's current ID does not need a new approval either: the ID names the same change, so the rewrite keeps every status, `approved` date, and workflow field (ADR 0005).

A done or abandoned change is final: only a small fix, or a prerequisite rewritten to a current ID after a key change, may still change its documents.

### II. Change documents live only in volumes

Change documents live in a volume at `<repository-id>/<KEY>-<NNNN>-<slug>/`. A volume is its own Git repository that the Logbook ignores, registered by name on each machine; the change owner chooses its remote, if any. All changes of one target repository live in one volume. Change documents are committed there, never in the Logbook. A change folder holds only `spec.md`, `plan.md`, and `tasks.md` (ADR 0002). Besides its change folders, a repository folder holds only its key record, `repository.toml`, which names the repository's current key and its key ranges (ADR 0004).

### III. The Logbook knows no other module

The Logbook keeps only its own data. It calls no other module and reads no other module's files. Its checks validate only the form of repository IDs, change IDs, tickets, remotes, branches, merge requests, harness types, harness models, and machine names, with one exception: they refuse a reference from an open change to a change in another registered volume, by a current or former change ID in a document body or in the prerequisites. Volumes are separate records, so one must not name another's changes; done and abandoned changes are exempt (ADR 0010). It does not know which harness types or harness models exist, and it never contacts a ticket tracker (ADR 0007).

### IV. The Logbook stays within its responsibilities

The Logbook is responsible for:

- Storing specifications, plans, and task lists, one folder per change.
- Defining their layout, templates, and statuses.
- Recording each document's status and approval.
- Recording each change's prerequisites, the queue flag, and claims.
- Recording each repository's key and its key ranges.
- Checking that the documents follow the format and approval order.
- Checking that an open change refers to no change in another volume.
- Setting a change to done or abandoned after the change owner confirms.
- Committing in each volume and keeping it in sync with its remote.

The Logbook is not responsible for:

- The process of writing, approving, and implementing changes. That belongs in `nautilus-bridge`.
- Architecture decision records. They live in each repository's own `docs/adr/`.
- Lasting knowledge, such as how-tos or spike results. That belongs in `nautilus-library`.

Work that belongs to another module goes to that module.

### V. The Logbook is reached only through its commands

Other modules reach the Logbook's data only through its commands, with text in and out: arguments, standard input, and `--json`. Its output carries content, never a path into its own store. Paths to the change owner's repositories are data, not store paths (ADR 0007). A remote location — the URL of a volume's remote without credentials, a commit that the remote has, and a document's path relative to the volume's root — is an address on that remote, not a path into the Logbook's store, and `show --json` may return it.

Its commands cover creating changes, reading and writing document text, approvals, statuses, and implementation fields. `list --json` and `show --json` keep returning document paths until a later Logbook change removes them.

### VI. The core does no I/O

The Logbook uses lean hexagonal architecture (ADR 0001). The core, in `src/domain/` and `src/commands/`, imports only other core files and does not use `console` or `process`. Files and Git are reached only through ports that the core defines, implemented by adapters in `src/adapters/`. The CLI adapter renders the data that use cases return; the core never writes output. Add a port only at a real boundary. `scripts/logbook.ts` wires the adapters to the commands. A test enforces this rule.

### VII. Every change follows the shared conventions

Every change to this repository follows the [shared Nautilus conventions](docs/conventions.md): the skill layout and the command-line contract. A change that departs from them changes `docs/conventions.md` first. The Logbook's copy is its own: a change to it may start in any module and follows in every other module's copy (ADR 0006). The conventions' content stays in that document; this rule holds only the obligation.

### VIII. The documentation is self-contained

The Logbook's documentation never mentions another Nautilus module's documentation. That covers links, file paths into another module (source and state paths too), plain-text citations of another module's ADRs by number, and pointers to its README, glossary, skills, or other documents. The Logbook restates in its own words what it needs. It may name another module, its commands, and its skills, and may link to a repository's root. Existing ADRs and constitution history entries stay as written. Logbook change documents are not covered (ADR 0006).

## Governance

- This file is the only source of the Logbook's mandatory rules. Other documents and skills link to a rule instead of copying it.
- A rule that comes from an architecture decision names its ADR. The ADR keeps the reasons and the rejected options.
- Change these rules only through the `update-constitution` skill and with the module owner's explicit approval. That skill sets the version and adds a Sync Impact Report at the top of this file.
