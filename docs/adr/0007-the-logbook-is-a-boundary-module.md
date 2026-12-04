---
status: accepted
---

# The Logbook is a boundary module

The Logbook records change documents and their statuses. It calls no other Nautilus module and no external service besides Git, and other modules reach it only through its `logbook` commands. These are the reasons behind its boundary, in its own words:

- **Only workflow modules call other modules.** A workflow module such as the Bridge calls the other modules. The Logbook is called and never calls another module, so it works on its own and a change in another module cannot break it.
- **The Logbook never contacts a ticket tracker.** A change may store a ticket ID, and the Logbook checks only its form. Reading or updating a tracker is the work of a workflow module, so the Logbook needs no tracker credentials and runs offline.
- **Modules reach each other only through their commands.** No module reads or writes another module's files, state, or source. The Logbook's volumes change only through `logbook` commands, so every change keeps its status, approval, and commit rules.
- **A merged merge request is the change owner's confirmation.** Only the change owner approves, finishes, or abandons a change. When the merge request of an approved change is merged, that merge is the change owner's confirmation that the change is done, and the Bridge's watcher sets it to done through `logbook` commands.
- **Commands are versioned and on PATH.** Each module installs its commands on `PATH` and versions their contract: commands, options, `--json` fields, and error codes. Callers branch on error codes, never on message text, so a message can change without breaking a caller.

## Considered options

- **Citing the Bridge's ADRs.** The Logbook's rules used to cite the Bridge's ADRs for these reasons, but a reader with only this repository could not read them ([ADR 0006](0006-documentation-is-self-contained.md)).
- **One ADR per Bridge ADR.** Five small ADRs would repeat one boundary five times; one ADR keeps it in one place.
