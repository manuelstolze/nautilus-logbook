# The Logbook uses lean hexagonal architecture

Every Nautilus module uses lean hexagonal architecture: the core does no I/O, ports exist only at real boundaries, code is organised per command, and each script has one composition root. The modules share this one rule; only the number of ports differs. Each module records the decision in its own ADR, and this is the Logbook's. Charts was the pilot (nautilus-charts ADR 0001), and the owner confirmed it before the Library and the Logbook followed.

The reasons are that implementation agents write most of the code, so the boundary must be one that a test can check; that the rules that cross modules need one shape in every module; and that the Bridge needs workflows that can be tested even when they interleave I/O.

In the Logbook, the core is `src/domain/` (the Logbook rules: names, documents, statuses, fields, frontmatter, change records, next change IDs, and the validation of `check`) and `src/commands/` (one use case per command and the port interface). The Logbook runs no Git command today; it only checks whether `changes/.git` exists. So the core defines exactly one port: a change store that reads the Logbook root, `changes/`, its repository and change folders, and the documents in them. Adapters in `src/adapters/` implement the store on the file system and handle the terminal. `scripts/logbook.ts` is the composition root. NLO-0007 adds a Git port when its commands commit in `changes/` and sync it with its remote.

This restructure comes before NLO-0007. NLO-0007 adds write commands, commits, a lock, and sync, which interleave Git, lock, and file I/O. Restructuring the 645-line script now is smaller than restructuring the larger script later, and the new commands then start in the right place instead of in new files under `scripts/`.

## Considered options

- **Functional core and imperative shell.** Rejected: it fits the Logbook well today, but the Bridge's decisions depend on intermediate I/O results, so its shell would grow into a thick, untested script, and every module should share one shape.
- **Classic layers.** Rejected: use cases import the real store and Git directly, so they stay tied to I/O and still need temporary folders to test.
- **Full hexagonal**, with interfaces inside the core as well. Rejected as ceremony: ports only at real boundaries give the same testability.
- **Vertical slices only.** Rejected: slices decide where files go but set no I/O boundary, so rules and I/O can mix again. The use cases are still organised per command.
- **A pattern chosen per module.** Rejected: without one shared rule there is no shared check, and agents would have to learn each module's shape.

## Consequences

- [Constitution rule VI](../../CONSTITUTION.md#vi-the-core-does-no-io) states the rule, and `tests/architecture.test.ts` enforces it with an allowlist: core files import only other core files and do not use `console` or `process`.
- NLO-0007 is planned again on the new layout before it is implemented, with its Git and lock code behind ports and adapters.
- Use cases are tested against an in-memory change store. Nothing yet checks that the fake behaves like the file store; whether they need shared contract tests is an open question.
- Every command reads the whole Logbook once. If that ever becomes slow, the port can gain a narrower read without changing the rules.
