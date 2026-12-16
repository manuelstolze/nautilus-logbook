---
status: accepted
---

# Changes refer to no change in another volume

Each volume is a separate record with its own remote and audience, for example one for personal modules and one for an employer's repositories. Nothing stopped a change in one volume from naming a change in another: document bodies did, and `logbook prerequisites` accepted a change ID from another volume. Such a reference leaks one volume's content into another, and it breaks on a machine where the other volume is not registered.

So the Logbook refuses a reference from an open change to a change in another registered volume:

- **A reference is a resolved change ID.** A text in a document body that has the form `<KEY>-<NNNN>` on word boundaries, code blocks included, or an entry of `prerequisites`, counts when it resolves, as a current or former ID, to a change in another volume. A text that resolves to no change, such as a ticket ID, is no reference.
- **One check serves every command.** `logbook check` reports each reference of an open change as an error. `new`, `write`, and `prerequisites` go through the same check after the write and refuse a write that adds one with `invalid-document`, restoring the files and committing nothing.
- **Closed changes are exempt.** A change is open while its specification is `draft` or `approved`. Done and abandoned changes are final apart from small fixes and prerequisite rewrites (rule I), so their references stay and are not reported.
- **A key change is not blocked.** A reference that the same change already held, in the same place, to the same change counts as there before, even when a key change renames the ID it resolves to.

Rule III of the constitution, which otherwise limits the checks to the form of IDs and fields, names this check as its one exception, and rule IV lists it among the Logbook's responsibilities. The Logbook still calls no other module: the check uses only the registered volumes it already reads. A reference to a change in a volume that is not registered on the machine cannot be found.

## Considered options

- **One rule in the Logbook check (chosen).** `check` and every write share one scan and the existing restore path and error code.
- **Separate pre-checks in each command.** Rejected: `new`, `write`, and `prerequisites` would each scan on their own, and the copies would drift from `check`.
- **Markdown-aware scanning that skips code blocks.** Rejected: an ID in a code block leaks as much as one in prose, and a simple scan stays predictable.
- **Flagging IDs that resolve to no change.** Rejected: it would block ordinary text, such as ticket IDs that share the change-ID form.
- **Checking every change and grandfathering the closed ones by a list.** Rejected: done and abandoned changes are final, and a list of exempt IDs would need upkeep with every change.
- **No check, a convention only.** Rejected: nothing would stop an agent or a person from writing such a reference.
