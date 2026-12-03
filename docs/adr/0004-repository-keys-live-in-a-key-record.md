---
status: accepted
---

# Repository keys live in a key record

The Logbook is the only owner of repository keys. Each repository folder in a volume holds a key record, `repository.toml`, that names the repository's current key and the key ranges it holds: each range names a key, its first change number, and an optional last one. A key can be recorded with `logbook key add` before the repository's first change. Change numbers count per key across every repository that holds or held it: the next number is the highest number used with the key plus 1, so a gap is never filled.

Numbers count per key so that a later change can rename a key and reuse a former key. A former holder's closed range keeps its numbers, and a new holder starts after them, so no change ID ever resolves to two changes.

## Considered options

- **Charts as the owner of keys.** Charts reserved keys before any change existed, but the Logbook enforced them only once a change existed, and the Bridge had to reconcile the two (`key-missing`, `key-conflict`, `key-drift`). Charts checks uniqueness only per catalog, and the Logbook can't read Charts ([rule III](../../CONSTITUTION.md#iii-the-logbook-knows-no-other-module)).
- **Keys derived only from change folder names.** A repository has no key before its first change, so a key can't be reserved, and a renamed key would leave old change IDs without a record of which repository held them.
- **One registry file per volume.** Every key edit would touch the same file, so concurrent edits from two machines would conflict, and the file would sit apart from the repositories it describes.

## Consequences

- `check`, `new`, and `next` need a key record for every repository folder; `list`, `show`, and `volumes` keep working without one. Existing volumes need a key record per repository after the upgrade, added with `logbook key add` by hand or by the Bridge's migration script.
- `next` and `new` no longer fill gaps. A change number left free stays free.
- Changing a key, closing a key range, and reusing a former key are left to a later change; the key record already holds the ranges they need.
