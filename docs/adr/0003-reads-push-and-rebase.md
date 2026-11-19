---
status: accepted
---

# Reads push and rebase

A read that is due to sync brings each volume level with its upstream, including by rebasing local commits after the Logbook check passes and then pushing them. A held lock or uncommitted edits prevents rebase and push; conflicts and sync failures leave the local state visible with a warning. The Logbook never force-pushes.

## Considered options

- **Have each Bridge caller run `logbook sync` on a timer.** Every caller would need its own timer, and the sync rules would live in two modules.
- **Wait for the volume lock.** The viewer reads every two seconds and could stall behind a long write.
- **Resolve conflicts automatically.** This could hide real disagreements.
