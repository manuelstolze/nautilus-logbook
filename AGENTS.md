# AGENTS.md

This repository is the Logbook, the Nautilus module that records the specification, plan, and task list of every change, with their statuses and approvals. Rules are in [CONSTITUTION.md](CONSTITUTION.md); conventions, checks, and commit messages are in [CONTRIBUTING.md](CONTRIBUTING.md); terms are in [GLOSSARY.md](GLOSSARY.md); the layout, statuses, and commands are in [docs/structure.md](docs/structure.md).

## Tools

The Nautilus modules are commands on `PATH`. Run `<tool> describe --json` for every command, option, output field, and error code, and pass `--json` when a command supports it.

| Tool | Holds | Scopes |
| --- | --- | --- |
| `logbook` | This repository's CLI: change documents in volumes, approvals, statuses, and implementation and workflow fields | Volumes: `logbook volumes`. Pass `--volume <name>` to `list`, `new`, and `next` when more than one volume is registered |
| `gh`, `glab` | Merge requests on GitHub and GitLab | – |

Change documents change only through `logbook` commands, never by editing files or running Git in a volume ([rule II](CONSTITUTION.md#ii-change-documents-live-only-in-volumes), [rule V](CONSTITUTION.md#v-the-logbook-is-reached-only-through-its-commands)). Only the change owner approves, finishes, or abandons a change ([rule I](CONSTITUTION.md#i-only-the-change-owner-approves)): to set a change to done or abandoned, or to release a claim, follow the [`logbook-status` skill](.agents/skills/logbook-status/SKILL.md).

Run `npm ci` once, then `npm run check` and `git diff --check` before committing.
