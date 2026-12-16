# Constitution history

This file holds the earlier Sync Impact Reports of [CONSTITUTION.md](../CONSTITUTION.md), newest first. The constitution keeps only its newest report. The `update-constitution` skill moves the previous report here when it adds a new one.

Each open follow-up ends with `(open)`, or with `(closed: <change or document>)` naming what closed it. A report with no follow-up has no marker. A later change that resolves an open follow-up marks it closed.

```text
4.9.0 (2026-12-14)
- Version: 4.8.0 → 4.9.0
- Changed rules: I adds that setting, replacing, or removing a change's
  `ticket` in `spec.md` keeps every approval while no machine has claimed
  the change; from the claim on, the ticket is fixed (ADR 0009). No other
  rule changes. Module-owner approval came through the change owner's
  approval of the NLO-0046 specification.
- Affected guidance: docs/constitution-history.md, docs/adr/README.md,
  ADR 0009, GLOSSARY.md, README.md, and docs/structure.md.
- Open follow-up: none.

4.8.0 (2026-12-04)
- Version: 4.7.0 → 4.8.0
- Changed rules: VIII added. The Logbook's documentation never mentions
  another Nautilus module's documentation and restates in its own words
  what it needs (ADR 0006). VII no longer starts a change to
  docs/conventions.md in another module or copies it unchanged: the
  Logbook's copy is its own, and a change to it may start in any module
  and follows in every other module's copy (ADR 0006). I, III, and V cite
  ADR 0007 for the module boundary instead of another module's ADRs; their
  meaning does not change. Module-owner approval came through the change
  owner's approval of the NLO-0034 specification.
- Affected guidance: docs/constitution-history.md, docs/adr/README.md,
  ADR 0006, ADR 0007, docs/conventions.md, CONTRIBUTING.md, GLOSSARY.md,
  README.md, docs/structure.md, and the logbook-status skill.
- Open follow-up: none.

4.7.0 (2026-12-04)
- Version: 4.6.0 → 4.7.0
- Changed rules: VII added. Every change follows docs/conventions.md, the
  shared skill layout and command-line contract, and a change that
  departs from it changes that document first, in the Bridge
  (nautilus-bridge ADR 0039). The preamble keeps CONTRIBUTING.md for the
  other conventions, such as branch names, commit messages, and checks,
  and points to rule VII for the shared conventions. No other rule
  changes. Module-owner approval came through the change owner's
  approval of the NLO-0033 specification.
- Affected guidance: docs/constitution-history.md, docs/conventions.md,
  CONTRIBUTING.md, and docs/structure.md.
- Open follow-up: none.

4.6.0 (2026-12-03)
- Version: 4.5.0 → 4.6.0
- Changed rules: I adds that rewriting a prerequisite to the same change's
  current ID after a key change keeps every approval and is allowed on done
  and abandoned changes (NLO-0031).
- Affected guidance: GLOSSARY.md, README.md, docs/structure.md, and ADR 0005.
- Open follow-up: none.

4.5.0 (2026-12-03)
- Version: 4.4.0 → 4.5.0
- Changed rules: II names the key record, `repository.toml`, as the only file
  in a repository folder besides its change folders. IV adds recording each
  repository's key and its key ranges (NLO-0030).
- Affected guidance: GLOSSARY.md, README.md, docs/structure.md,
  docs/getting-started.md, and ADR 0004.
- Open follow-up: none.

4.4.0 (2026-12-03)
- Version: 4.3.0 → 4.4.0
- Changed rules: I adds that a done or abandoned change is final: only a small
  fix may still change its documents. Governance names the module owner, not
  the repository owner, as the person who approves rule changes (NLO-0028).
- Affected guidance: GLOSSARY.md, README.md, docs/structure.md, and the
  logbook-status skill.
- Open follow-up: none.

4.3.0 (2026-12-01)
- Version: 4.2.0 → 4.3.0
- Changed rules: I lists `harness-model` and `review-request` as implementation
  fields that keep approval. III validates the form of harness models and says
  the Logbook does not know which harness models exist (NLO-0027).
- Affected guidance: GLOSSARY.md, README.md, and docs/structure.md.
- Open follow-up: none.

4.2.0 (2026-11-25)
- Version: 4.1.0 → 4.2.0
- Changed rules: I lists `target-machine` with `queued` and `claimed-by` as
  workflow fields. Setting or removing these fields keeps approvals (NLO-0025).
- Affected guidance: GLOSSARY.md, docs/structure.md, README.md, and the
  logbook-status skill.
- Open follow-up: none.

4.1.0 (2026-11-19)
- Version: 4.0.2 → 4.1.0
- Changed rules: V permits `show --json` to return a remote location on a
  volume's remote, not a path into the Logbook's store (NLO-0020).
- Affected guidance: docs/structure.md.
- Open follow-up: remove the temporary document paths from `list --json` and
  `show --json`. (open)

4.0.2 (2026-11-19)
- Version: 4.0.1 → 4.0.2
- Changed rules: II's heading loses its trailing period. The rule's meaning and
  its anchor stay the same. The earlier Sync Impact Reports move to
  docs/constitution-history.md (NLO-0017).
- Affected guidance: docs/constitution-history.md.
- Open follow-up: none.

4.0.1 (2026-11-19)
- Version: 4.0.0 → 4.0.1
- Changed rules: V drops the sentence that the Bridge still writes in
  `changes/` directly, which is no longer true, and the reference to that
  switch. The rule's meaning stays the same (NLO-0016).
- Affected guidance: none.
- Open follow-up: the Logbook change that removes the document paths from
  `list --json` and `show --json`. (open)

4.0.0 (2026-11-18)
- Version: 3.4.0 → 4.0.0
- Changed rules: II now places change documents in named, independent volumes
  and keeps one target repository's changes together. IV assigns sync to each
  volume.
- Affected guidance: README.md, docs/structure.md, GLOSSARY.md, ADR 0002,
  the migration guide, and the logbook-status skill.
- Open follow-up: the Bridge change adapts to volume selection and the new
  `check` warnings. (closed: NBR-0036)

3.4.0 (2026-11-18)
- Version: 3.3.0 → 3.4.0
- Changed rules: I adds `harness-type`, the harness type of the implementation
  agent that the change owner chose, to the implementation fields in `spec.md`
  that need no new approval (NLO-0012). III adds harness types and machine names
  to the values whose form the checks validate, and states that the Logbook does
  not know which harness types exist.
- Affected guidance: docs/structure.md and the logbook-status skill.
- Open follow-up: the Bridge change that uses the field (nautilus-bridge
  NBR-0025). (closed: NBR-0025)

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
  the claim. (closed: NBR-0023, NBR-0024, NBR-0025) The list of checks in CONTRIBUTING.md does not name the new fields yet. (closed: NLO-0028)

3.2.0 (2026-11-13)
- Version: 3.1.0 → 3.2.0
- Changed rules: new rule VI. The Logbook uses lean hexagonal architecture: the core
  in `src/domain/` and `src/commands/` does no I/O, files and Git are reached only
  through ports, and a test enforces the rule (ADR 0001).
- Affected guidance: docs/structure.md and CONTRIBUTING.md.
- Open follow-up: plan NLO-0007 again on the new layout, and the Bridge. (closed: NLO-0007 and nautilus-bridge ADR 0014)

3.1.0 (2026-11-12)
- Version: 3.0.0 → 3.1.0
- Changed rules: V. The temporary exceptions no longer end when each command lands.
  The Bridge's direct writes end when the Bridge switches to the commands, and the
  document paths in `list --json` and `show --json` end with a later Logbook change
  after that switch.
- Affected guidance: none.
- Open follow-up: the Logbook change that adds the commands, the Bridge change that
  uses them, and the Logbook change that removes the paths. (closed: NLO-0007 and NBR-0022 for the commands and their use; open for removing the paths)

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
  `logbook sync`, and removes document paths from `list --json` and `show --json`. (closed: NLO-0007 for the commands; open for removing the paths)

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
  small-fix list, and should update the list of checks in CONTRIBUTING.md. (closed: NLO-0006)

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
  the nautilus-bridge overview. (closed: the 1.0.1 correction)
```
