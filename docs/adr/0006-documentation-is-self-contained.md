---
status: accepted
---

# Documentation is self-contained

The Logbook's documentation never mentions another Nautilus module's documentation: no link to it, no file path into another module (source and state paths too), no ADR citation such as "Bridge ADR 0006", and no pointer to its README, glossary, skills, or other documents. When the Logbook needs a fact or a reason from another module, it states it in its own words. It may name another module, its commands, and its skills, and it may link to a repository's root.

A reader, person or agent, may have only this repository: a clone, a package, or an agent's worktree. Nautilus may also be installed in part, so a module that another module's documentation points to may not be there at all. A reference into another module's documentation then leads nowhere, and the reader cannot follow the rule or reason it stood for.

The Logbook owns its copies of `docs/conventions.md` and `.agents/skills/engineering/`. They hold the same text as the other modules' copies, but no module is their source: a change to them may start in any module and follows in every other module's copy. The copy of `docs/conventions.md` cites the Logbook's own ADRs.

Existing ADRs and constitution history entries stay as written, because they are records. Logbook change documents are data about other repositories and are not covered.

## Considered options

- **Links and paths only.** Forbidding links and file paths but allowing plain-text citations such as "Bridge ADR 0006" would still send the reader to a document they may not have.
- **Verbatim copies with a source line.** Copying the shared files unchanged, with a line naming the Bridge as their source, keeps them identical, but every copy then points into the Bridge, and the Bridge's ADR links break in a module that is installed alone.
- **An automated check.** A link check in `npm run check` would catch new references, but plain-text citations are hard to match without false hits, and the change owner chose review only. The copies may drift, which the change owner accepted.
