# Architecture decisions

This folder holds the Logbook's architecture decision records (ADRs). An ADR records that a decision was made and why. [CONSTITUTION.md](../../CONSTITUTION.md) holds the mandatory rules; a rule that comes from an ADR names it.

## When to write one

Write an ADR only when a decision is hard to reverse, would surprise a reader without context, and was a real trade-off between alternatives. Skip it when any of the three is missing.

## Format and numbering

Follow [the ADR format](../../.agents/skills/engineering/domain-modeling/ADR-FORMAT.md). Name the file `NNNN-<slug>.md`, with the next free four-digit number.

## Changing a decision

Do not rewrite an accepted ADR. Record a changed decision in a new ADR that names the one it replaces. In the same change, set the old ADR's `status:` to `superseded by ADR NNNN`, or to `partly superseded by ADR NNNN` when the new ADR replaces only part of it, and update its status in [Records](#records). The status is metadata, so it may change in an accepted ADR. Fixing typos and broken links is allowed.

When a changed decision affects a constitution rule, change the rule through the `update-constitution` skill and update its ADR reference in the same change.

## Records

Each ADR with its status, as its frontmatter holds it:

- [ADR 0001: The Logbook uses lean hexagonal architecture](0001-hexagonal-architecture.md) (partly superseded by ADR 0002).
- [ADR 0002: Change documents live in independent volumes](0002-changes-live-in-independent-volumes.md) (accepted)
- [ADR 0003: Reads push and rebase](0003-reads-push-and-rebase.md) (accepted)
- [ADR 0004: Repository keys live in a key record](0004-repository-keys-live-in-a-key-record.md) (accepted)
- [ADR 0005: Key changes keep folders and numbers](0005-key-changes-keep-folders-and-numbers.md) (accepted)
- [ADR 0006: Documentation is self-contained](0006-documentation-is-self-contained.md) (accepted)
- [ADR 0007: The Logbook is a boundary module](0007-the-logbook-is-a-boundary-module.md) (accepted)
- [ADR 0008: Oxlint checks the Logbook with type-aware rules](0008-oxlint-type-aware-linting.md) (accepted)
- [ADR 0009: A ticket is fixed once the change is claimed](0009-a-ticket-is-fixed-once-the-change-is-claimed.md) (accepted)
- [ADR 0010: Changes refer to no change in another volume](0010-changes-refer-to-no-change-in-another-volume.md) (accepted)
