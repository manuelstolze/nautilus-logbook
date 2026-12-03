---
status: accepted
---

# Reads push and rebase

A read that is due to sync brings each volume level with its upstream, including by rebasing local commits after the Logbook check passes and then pushing them. A held lock or uncommitted edits prevents rebase and push; conflicts and sync failures leave the local state visible with a warning. The Logbook never force-pushes.

## Considered options

- **Have each Bridge caller run `logbook sync` on a timer.** Every caller would need its own timer, and the sync rules would live in two modules.
- **Wait for the volume lock.** The viewer reads every two seconds and could stall behind a long write.
- **Resolve conflicts automatically.** This could hide real disagreements.

## Consequences

- Reading the Logbook can change a volume's remote: a read that is due to sync may push the change owner's local commits, rebased onto the upstream, without a write command. The change owner should expect `list`, `show`, `next`, and `check` to publish local commits.
- Local commits get new hashes when a read rebases them. The change owner should not rely on the hash of an unpushed commit.
- A conflicting rebase is not resolved: the read warns with the volume name and leaves the volume diverged. The change owner resolves it with [Resolving a diverged volume](../structure.md#resolving-a-diverged-volume).
- `NAUTILUS_LOGBOOK_SYNC_INTERVAL=off` turns this off when the change owner wants reads that never touch the remote.
