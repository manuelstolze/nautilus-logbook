---
name: logbook-status
description: Set a Logbook specification to done or abandoned after the change owner confirms.
---

# Logbook status

Use this skill when the change owner asks to finish or abandon a Logbook change. The Logbook is the record of specifications, plans, and task lists for Nautilus repositories.

## Find the change

1. Identify the change ID in the form `<KEY>-<NNNN>`. Ask the change owner if it is unclear.
2. From the Logbook root, run `npm run --silent logbook -- show <change-id>`. It prints each document's status.
3. Read the documents with `npm run --silent logbook -- show <change-id> --document <spec|plan|tasks>` when they exist.

Change folders use `<KEY>-<NNNN>-<slug>`. A repository key has 2 to 5 characters and starts with an uppercase letter. The other characters are uppercase letters or digits. A spec may have an optional `ticket` field. `logbook check` validates its form. It does not contact a tracker.

A spec may also have the implementation fields `remote`, `branch`, `merge-request`, and `merge-request-status`. The Bridge records them as facts about the implementation. This skill never changes them.

## Other ways to done

The Bridge's `bridge merge-request` command also sets an `approved` specification to `done` when its merge request is merged and the plan and task list are approved. The change owner running that command is the confirmation. This skill does not rely on that: it still asks the change owner to confirm.

## Confirm with the change owner

Always ask the change owner to confirm before changing a status. State the repository, change, target status, and exact reason if the target is `abandoned`. Do not treat the original request as confirmation.

For example:

> Confirm setting `NBR-0001` to `done`?

For abandonment, ask the change owner to confirm the one-line reason too. Do not invent a reason.

## Set the status

After the change owner confirms, run one command from the Logbook root:

- **Done:** `npm run --silent logbook -- done <change-id>`
- **Abandoned:** `npm run --silent logbook -- abandon <change-id> --reason "<change owner's one-line reason>"`

The command checks the conditions, changes only the specification's frontmatter, runs `logbook check`, commits only `spec.md` in `changes/`, and syncs `changes/` with its remote:

- `done` needs an approved specification, plan, and task list. It keeps the `approved` date and commits with `✅ chore(logbook): mark <change-id> done`.
- `abandon` works from any status. It removes the `approved` date, adds the reason, and commits with `🚫 chore(logbook): abandon <change-id>`.

Do not edit the documents or run Git in `changes/` yourself.

If the command fails, nothing is changed. Report its error to the change owner, for example a missing approval or a document with uncommitted edits. If it says that `changes/` is not a Git repository, ask the change owner to set it up with `git init changes` or `git clone <url> changes`.

## Report

Report the new status, the commit from the command's output, and any sync warning it printed, for example that the remote of `changes/` could not be reached and the commit stays local until a later write or `logbook sync`.
