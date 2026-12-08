---
name: logbook-status
description: Set a Logbook specification to done or abandoned, or release a change's claim, after the change owner confirms.
---

# Logbook status

Use this skill when the change owner asks to finish or abandon a Logbook change, or to release the claim on one. The Logbook is the record of specifications, plans, and task lists for Nautilus repositories.

## Find the change

If `logbook` is not found, stop and ask the change owner to install the command as the [README](../../../README.md#install) shows.

1. Identify the change ID in the form `<KEY>-<NNNN>`. Ask the change owner if it is unclear.
2. Run `logbook show <change-id>`. It prints each document's status. `logbook describe --json` lists every command and error code.
3. Read the documents with `logbook show <change-id> --document <spec|plan|tasks>` when they exist.

Change folders use `<KEY>-<NNNN>-<slug>`. A repository key has 3 to 5 characters and starts with an uppercase letter. The other characters are uppercase letters or digits. Keys prefer 3 characters and use 4 or 5 only when no fitting 3-character key is free. Each repository's key and key ranges live in its key record, `repository.toml` ([docs/structure.md](../../../docs/structure.md#key-records)); this skill never changes it. A spec may have an optional `ticket` field. `logbook check` validates its form. It does not contact a tracker.

A spec may also have the implementation fields `remote`, `branch`, `merge-request`, `merge-request-status`, `harness-type`, `harness-model`, and `review-request` ([docs/structure.md](../../../docs/structure.md#documents)). The Bridge records them as facts about the implementation. This skill never changes them.

A spec may also name its `prerequisites`, carry the queue flag `queued: yes`, and name a target machine in `target-machine`. Use `logbook queue <change-id> [--machine <name>]` to set the queue fields; without `--machine`, it clears `target-machine`. The target machine's watcher alone may delegate the change. A claim is recorded in `claimed-by`; this skill only removes it with `release`.

## Other ways to done

A merged merge request of a change with an approved specification, plan, and task list counts as the change owner's confirmation that the change is done, because the change owner merges it on the host ([rule I of the constitution](../../../CONSTITUTION.md#i-only-the-change-owner-approves)). The Bridge's watcher (`bridge watch`) sets such a specification to `done` without asking again, and `bridge merge-request` does the same once when no watcher runs ([ADR 0007](../../../docs/adr/0007-the-logbook-is-a-boundary-module.md)). When the change owner asks this skill to mark a change done, still ask them to confirm: the request alone is not a merged merge request.

## Confirm with the change owner

Always ask the change owner to confirm before changing a status or releasing a claim. State the repository, change, target status, and exact reason if the target is `abandoned`. Do not treat the original request as confirmation.

For example:

> Confirm setting `NBR-0001` to `done`?

For abandonment, ask the change owner to confirm the one-line reason too. Do not invent a reason. If `show --json` gives `queued: true` or a `claimed_by` machine, name the queue flag, the target machine, and the claiming machine in the question, because abandoning removes them:

> Confirm abandoning `NBR-0001`, queued for `laptop-1` and claimed by `laptop-2`, with the reason "No longer needed"?

To release a claim, name the machine from `claimed-by` in `show --json`, for example:

> Confirm releasing the claim of `laptop-1` on `NBR-0001`?

## Set the status

After the change owner confirms, run one command:

- **Done:** `logbook done <change-id>`
- **Abandoned:** `logbook abandon <change-id> --reason "<change owner's one-line reason>"`
- **Release the claim:** `logbook release <change-id>`

The command checks the conditions, changes only the specification's frontmatter, runs `logbook check`, commits only `spec.md` in the volume that holds the change, and syncs that volume with its remote:

- `done` needs an approved specification, plan, and task list. It keeps the `approved` date and commits with `✅ chore(logbook): mark <change-id> done`.
- `abandon` needs an open change, one that is `draft` or `approved`; it refuses a `done` or `abandoned` change with the error code `refused`. It removes the `approved` date and the queue and claim fields `queued`, `target-machine`, and `claimed-by`, keeps the implementation fields, adds the reason, and commits with `🚫 chore(logbook): abandon <change-id>`.
- `release` needs a claimed change. It removes `claimed-by`, keeps `target-machine`, `remote`, `branch`, the merge request fields, and every status and date, and commits with `🔧 chore(logbook): release <change-id> claim`.

Do not edit the documents or run Git in a volume yourself.

If the command fails before it commits, nothing is changed. Report its error to the change owner, for example a missing approval (error code `approval-order`), a finished change (error code `refused`), or a document with uncommitted edits. If it fails with `push-rejected`, the commit stays local: the remote rejected the push again after one rebase. Report it; the change owner runs `logbook sync`, or resolves the conflict with [Resolving a diverged volume](../../../docs/structure.md#resolving-a-diverged-volume). Do not run Git in the volume yourself. If it says that the change's volume is not a Git repository, ask the change owner to restore or repair that volume before you retry.

## Report

Report the new status or the released claim, the commit from the command's output, and any sync warning it printed, for example that the remote of the change's volume could not be reached and the commit stays local until a later write or `logbook sync`.
