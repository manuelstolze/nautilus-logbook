---
name: logbook-status
description: Set a Logbook specification to done or abandoned after the change owner confirms.
---

# Logbook status

Use this skill when the change owner asks to finish or abandon a Logbook change. The Logbook is the record of specifications, plans, and task lists for Nautilus repositories.

## Find the change

1. Identify the change ID in the form `<KEY>-<NNNN>`. Ask the change owner if it is unclear.
2. From the Logbook root, run `npm run logbook -- show <change-id>`.
3. Read the change's `spec.md`, `plan.md`, and `tasks.md` when they exist. Check the current frontmatter. Check the Git status with `git -C changes status`.
4. If the target specification has unrelated local edits, stop and ask the change owner before proceeding.

Change folders live in `changes/<repository-id>/<KEY>-<NNNN>-<slug>/`. `changes/` is its own Git repository, which the Logbook ignores. Run every Git command for change documents with `git -C changes`. Paths from `logbook show` start with `changes/`. Drop that prefix in `git -C changes` commands.

Change folders use `<KEY>-<NNNN>-<slug>`. A repository key has 2 to 5 characters and starts with an uppercase letter. The other characters are uppercase letters or digits. A spec may have an optional `ticket` field. `logbook check` validates its form. It does not contact a tracker.

A spec may also have the implementation fields `remote`, `branch`, `merge-request`, and `merge-request-status`. The Bridge records them as facts about the implementation. This skill never edits them.

## Other ways to done

The Bridge's `bridge merge-request` command also sets an `approved` specification to `done` when its merge request is merged and the plan and task list are approved. The change owner running that command is the confirmation. This skill does not rely on that: it still asks the change owner to confirm.

## Confirm with the change owner

Always ask the change owner to confirm before changing a status. State the repository, change, target status, and exact reason if the target is `abandoned`. Do not treat the original request as confirmation.

For example:

> Confirm setting `NBR-0001` to `done`?

For abandonment, ask the change owner to confirm the one-line reason too. Do not invent a reason.

## Check the preconditions

After the change owner confirms, check these conditions:

- **Done:** The specification is `approved`. The plan and task list are both `approved`. Each approved document has a valid `approved: YYYY-MM-DD` date. The specification keeps its existing approval date.
- **Abandoned:** The change owner provided a non-empty, one-line reason. The specification can have any current status.

If a condition fails, stop and tell the change owner what is missing. Do not make a partial status change.

## Update the specification

Edit only the `status`, `approved`, and `reason` fields in the frontmatter of `spec.md`. Do not edit the implementation fields, the body, the plan, or the task list.

- **Done:** Change `status: approved` to `status: done`. Keep the `approved` date. Do not add a reason.
- **Abandoned:** Set `status: abandoned`, remove any `approved` field, and add `reason: <change owner's one-line reason>`. Do not add an `approved` field.

Keep the reason on one line. If it contains characters that do not fit the simple `key: value` frontmatter format, ask the change owner to provide a plain one-line reason.

## Check and commit

1. Run `npm run logbook -- check` from the Logbook root. If it reports errors, do not commit. Report the errors to the change owner. If it warns that `changes/` is missing or is not a Git repository, stop and ask the change owner to set it up with `git init changes` or `git clone <url> changes`.
2. Review the diff with `git -C changes diff`. Confirm that only the target specification's frontmatter changed.
3. Stage only that `spec.md` file with `git -C changes add <repository-id>/<change-folder>/spec.md`. Commit it with `git -C changes commit` and a Gitmoji conventional commit message, such as:
   - `✅ chore(logbook): mark NBR-0001 done`
   - `🚫 chore(logbook): abandon NBR-0001`
4. Report the status change, check result, and commit ID. Do not push.
