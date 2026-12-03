---
status: accepted
---

# Key changes keep folders and numbers

A repository's key can change with `logbook key change`, and no reference to a change may break: folder paths, default-branch URLs, links in instructions, merge-request permalinks, and prerequisites.

Change folders are frozen: a folder keeps the key it was created with, so every path and link to it keeps working. A change keeps its number. Its change ID is derived, not stored: the repository's current key and the change's number, as long as a key range of the current key holds the number. Its former IDs are the other keys whose ranges hold the number, oldest first, and each former ID still resolves to the same change in every command.

A key change renumbers nothing. The old key's open range closes at the highest number the repository used with it, and a range of the new key opens at the same first number, so every former ID maps to exactly one current ID by swapping the key. An open range with no change in it is dropped, which releases the key, for example after a typo.

Another repository takes a former key only with an explicit `--reuse`, on `key add` or `key change`. Its range starts after the highest number ever used with the key, so the former holder's closed range keeps its numbers and an old ID never names two changes. A repository takes its own former key back without `--reuse`.

After a key change, `prerequisites` entries that name a renamed change are rewritten to its current ID in every registered volume, one commit per volume. The rewrite keeps every status, approval date, and workflow field, also on done and abandoned changes, because the ID names the same change ([rule I](../../CONSTITUTION.md#i-only-the-change-owner-approves)). A volume that fails becomes a warning, since its old IDs still resolve.

## Considered options

- **Renaming change folders.** It would break folder paths, default-branch URLs, and links in instructions, and every volume clone would see a mass rename.
- **Stub files at old paths.** A stub would break [rule II](../../CONSTITUTION.md#ii-change-documents-live-only-in-volumes), which allows only `spec.md`, `plan.md`, and `tasks.md` in a change folder, and every tool would need to follow it.
- **Key-free folder names.** Folders named only by number and slug would survive a key change, but they would break every existing path, need a migration of every volume, and lose the key from the place readers look first.
- **Alias-only prerequisites.** Leaving prerequisites on former IDs would work because former IDs resolve, but readers and tools would see two IDs for one change indefinitely. Prerequisites are the one field the Logbook reads as IDs, so it rewrites them; document prose, branches, and merge requests keep the IDs they were written with.
- **Reuse without ranges.** Taking a former key and counting from 1 would give an old ID to a new change, so one ID would name two changes.

## Consequences

- `list` and `show` return `id` and `key` from the current key and a `former_ids` field; `path` keeps the frozen folder.
- `check` accepts a folder whose key a range of its repository holds for its number, and reports an ID that resolves to two changes and a prerequisite cycle that exists only through former IDs.
- `key change` refuses while a change of the repository is queued or claimed, so a watcher or agent never sees IDs shift under it.
- Deriving IDs from the key record touches every record; a repository without a key change keeps its folder IDs and an empty `former_ids`.
