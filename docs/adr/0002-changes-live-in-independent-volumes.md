---
status: accepted
---

# Change documents live in independent volumes

The Logbook needs to keep changes for different target repositories on different Git hosts. Each volume is an independent Git repository with its own history and optional remote. The change owner registers volumes by name on each machine, keeps all changes of one target repository in one volume, and chooses a volume for every new repository; there is no default volume.

## Considered options

- **One repository with tags:** all changes still share one history and one remote.
- **Sub-folders in one repository:** this has the same shared history and remote.
- **A default volume:** a new repository could go to the wrong host without an explicit choice.
- **One volume per change:** changes for one target repository would split across histories and remotes.
- **One Logbook checkout per area:** each checkout would need its own setup and would not check IDs or repository keys across areas.

Named volumes give each group an independent history and remote while keeping the Logbook as one checkout. Commands find changes by ID across the registered volumes and do not print their paths.

## Consequences

- A new target repository needs a volume choice when more than one volume is registered.
- Each volume syncs with its own remote.
- Commands find a change by ID across volumes and print no volume path.
- A change cannot move between volumes through a command.
