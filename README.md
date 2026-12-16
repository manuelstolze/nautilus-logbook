<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/nautilus/lockup-dark.svg">
    <img src="brand/nautilus/lockup.svg" alt="Nautilus" height="120">
  </picture>
</p>

<hr/>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/lockup-dark.svg">
    <img src="brand/lockup.svg" alt="Nautilus logbook" height="80">
  </picture>
</p>

The Logbook holds the specification, plan, and task list for each change to a repository. It defines their layout, templates, statuses, and checks.

## Service map

```mermaid
flowchart LR
    Bridge[nautilus-bridge]
    Mod[herdr-app-config mod]
    Logbook[(nautilus-logbook)]

    Bridge -.->|documents and approvals| Logbook
    Mod -.->|logbook list| Logbook
```

The Bridge is the Logbook's main user. It writes the documents, records the change owner's approvals, and shows the changes in its viewer, `bridge view`. The herdr-app-config mod is a second reader: it shows the changes from `logbook list --json`. Without the Logbook, the Bridge offers an unrecorded change. The Logbook depends on no other module and knows nothing about them.

## Changes

| Document | Holds | Statuses |
| --- | --- | --- |
| `spec.md` | What the change must achieve and why | `draft` → `approved` → `done` or `abandoned` |
| `plan.md` | How the change will be made and checked | `draft` → `approved` |
| `tasks.md` | The ordered tasks that implement the plan | `draft` → `approved` |

- Each change has a folder `<repository-id>/<KEY>-<NNNN>-<slug>/` inside its volume, for example `nautilus-bridge/NBR-0013-merge-requests/`.
- A volume is an independent Git repository for recorded changes. It has a name, its own history, and an optional remote.
- Every target repository's changes live in one volume. A new target repository needs `--volume` when more than one volume is registered. There is no default volume.
- A change refers to no change in another volume. `new`, `write`, and `prerequisites` refuse a title, body, or prerequisite of an open change that names, by its current or former ID, a change in another registered volume, and `check` reports such a cross-volume reference. Done and abandoned changes are exempt, and a volume that is not registered on the machine is not known; [docs/structure.md](docs/structure.md#cross-volume-references) describes the rule.
- Each repository folder holds a key record, `repository.toml`, with the repository's current key and its key ranges. Record the key with `logbook key add` before the repository's first change; [docs/structure.md](docs/structure.md#key-records) describes the key record.
- The change ID is the repository key followed by a four-digit number counted per key across every repository that holds or held it, for example `NBR-0013`. The next number is the highest one used with the key plus 1.
- A repository's key can change with `logbook key change`. Change folders are frozen: they keep the key they were created with, and a change keeps its number. Its ID follows the current key, its former IDs still work in every command, and prerequisites are rewritten to current IDs; [docs/structure.md](docs/structure.md#key-changes-and-former-ids) describes key changes and `--reuse` for a former key.
- The specification and plan are drafted and approved together. The task list follows once both are approved. Only the change owner approves.
- The specification's status is the status of the whole change. `done` and `abandoned` are final; the [lifecycle](docs/structure.md#lifecycle) shows every status, the queue and claim, and the commands that move a change.
- `templates/` holds one template per document. The Logbook ignores each volume, so it can be shared without change documents.

```markdown
---
status: approved
approved: 2026-11-10
ticket: ABC-12345
---

# Specification: <title>
```

## Use

Ask an agent, for example Pi or Claude, in a clone of the [Bridge](https://github.com/manuelstolze/nautilus-bridge) to specify, plan, and draft tasks for a change: name the target repository and say what should change. The agent writes the specification, plan, and task list with `logbook` commands and asks you to approve each one. The public companion modules are [nautilus-bridge](https://github.com/manuelstolze/nautilus-bridge) and [nautilus-library](https://github.com/manuelstolze/nautilus-library). From this repository, or from [the deck](#use-the-skill-on-the-deck), the `logbook-status` skill handles these requests:

- "Mark `<change-id>` as done", "Abandon `<change-id>` because …", or "Release the claim on `<change-id>`" asks you to confirm before it changes the change.

Or run the `logbook` command from any folder once you have [installed](#install) it:

```bash
logbook init <name> <path> [--remote <url>]
logbook clone <name> <path> --remote <url>
logbook volumes [--json]
logbook list              # filters: --repo, --status, --volume
logbook show <change-id> [--document spec|plan|tasks]
logbook next <key> [--repo <id> --slug <slug>] [--volume <name>]
logbook check
logbook key add <key> --repo <id> [--volume <name>] [--reuse]   # before a repository's first change
logbook key change <key> --repo <id> [--reuse]   # change a repository's key
logbook key list [--repo <id>] [--volume <name>]
logbook new <key> --repo <id> --slug <slug> --title "<title>" [--ticket <ID>] [--volume <name>]
logbook write <change-id> spec|plan|tasks [--fix "<what>"] < body.md
logbook approve <change-id> spec plan        # or: tasks
logbook done <change-id>
logbook abandon <change-id> --reason "<one line>"
logbook record <change-id> [--remote <url>] [--branch <name>] [--merge-request <url>] [--merge-request-status <status>] [--harness-type <name>] [--harness-model <id>] [--review-request <yes|no>] [--ticket <ID|none>]
logbook prerequisites <change-id> [<change-id>...]   # none: remove them
logbook queue <change-id> [--machine <name>]
logbook unqueue <change-id>
logbook claim <change-id> --machine <name> [--remote <url>] [--branch <name>]
logbook release <change-id>
logbook sync
logbook describe --json   # every command, its options and output, and every error code
logbook --version         # add --json for {"module": "logbook", "version": "…"}
```

Use `logbook record <change-id> --harness-model <id>` to record the harness model; `none` removes it. Use `--review-request yes` to request an advisory review of the merge request, or `no` to remove that request. The model is one token of 1–100 non-whitespace, non-control characters. The Logbook checks only its form and knows no model list.

Use `logbook record <change-id> --ticket <ID>` to set or replace a change's ticket, or `--ticket none` to remove it; every approval stays. On a claimed change, `record --ticket` refuses with `refused`, names the claiming machine, and changes nothing, also when the call sets other fields, because the implementation's branch and commits already use the old ticket.

Use `logbook queue <change-id> --machine <name>` to record a target machine in `target-machine`. That machine's watcher alone may delegate the change. Without `--machine`, `queue` clears any earlier target.

`logbook init work ~/logbook/example` creates and registers a `work` volume at that example path. `init` always needs `<name>` and `<path>`; a relative path resolves against the current directory, and a volume must not lie inside the Logbook root. Use `init --remote <url>` with an empty remote to push an initial commit and set up syncing. Use `logbook clone <name> <path> --remote <url>` to copy an existing volume. `logbook volumes` lists registered volumes without their paths and flags any volume inside the Logbook root. `--ticket <ID>` is optional. It stores a ticket reference in `spec.md`; the Logbook checks its form and does not contact a tracker. List prints one line per change. Add `--json` when another tool reads a result. With `--json`, a failure prints `{"error": {"code", "message", "details"}}` and exits with 1 for a usage error, 2 for not found, 3 for a refusal, and 4 for an external failure; [docs/structure.md](docs/structure.md#errors-and-exit-codes) lists the codes. Use `--volume <name>` to filter `list` and `key list` or to choose a volume for `key add`, `new`, and `next`. `new` and `next` need the repository's key record; after upgrading to 2.0.0, add one with `logbook key add` for each repository of an existing volume, or `check` fails. The commands are the only way to change documents: each write command checks the result, commits only the documents it changed in the change's volume, and syncs that volume with its remote. Do not edit the files or commit with Git in a volume yourself. The only exceptions are two recipes that the change owner runs: [resolving a diverged volume](docs/structure.md#resolving-a-diverged-volume) after sync warns about a conflicting rebase, and [moving a repository to another volume](docs/structure.md#moving-a-repository-to-another-volume). [docs/structure.md](docs/structure.md#the-logbook-service) describes each command.

## Requirements

| Needs | Without it |
| --- | --- |
| Node 26 or later | The `logbook` command stops with the error code `unsupported-runtime`. The Markdown documents stay readable. |
| Git and at least one registered volume | `list` and `show` behave as for an empty Logbook, and `check` gives the setup hint. Write commands need a registered volume. |
| A remote for a volume | Commands work locally, but that volume does not sync between machines. |

## Install

The Logbook installs with Homebrew from the public tap `manuelstolze/nautilus`. Add the tap and trust it, as described at [manuelstolze/homebrew-nautilus](https://github.com/manuelstolze/homebrew-nautilus):

```bash
brew tap manuelstolze/nautilus
brew trust --tap manuelstolze/nautilus
```

Then install the command:

```bash
brew install manuelstolze/nautilus/nautilus-logbook
logbook --version
```

Update it with `brew upgrade nautilus-logbook`, and remove it with `brew uninstall nautilus-logbook`.

If you linked `logbook` from a checkout before, remove the old `~/.local/bin/logbook` link, before or after installing with Homebrew; otherwise it can shadow the installed command. Check with `ls -l ~/.local/bin/logbook` that it is your link, delete it with `rm ~/.local/bin/logbook`, and open a new shell.

## Use the skill on the deck

The deck is the folder that `bridge deck init` sets up for Nautilus agent sessions. To use the `logbook-status` skill there, run `bridge deck init` first, then find the deck path with `bridge settings` (`~/nautilus` by default). Link the installed skill into the deck's skill folders, `.agents/skills` for Pi and `.claude/skills` for Claude, with the deck path in place of `<deck>`. Write it in full, such as `$HOME/nautilus`: `~` does not expand inside quotes.

```bash
ln -sfn "$(brew --prefix)/opt/nautilus-logbook/libexec/.agents/skills/logbook-status" "<deck>/.agents/skills/logbook-status"
ln -sfn "$(brew --prefix)/opt/nautilus-logbook/libexec/.agents/skills/logbook-status" "<deck>/.claude/skills/logbook-status"
```

Create the links once on each machine. Homebrew's `opt` path always points to the installed version, so the links survive `brew upgrade`, and a later `bridge deck init` leaves them alone. To develop the skill, point the same two links at `.agents/skills/logbook-status` in your checkout instead.

Link the skill onto the deck only, not at user level in `~/.claude/skills` or `~/.agents/skills`. It sets changes to done or abandoned and releases claims, which only the change owner may confirm, so implementation agents in worktrees must not have it.

## Setup

New to the Logbook? [docs/getting-started.md](docs/getting-started.md) takes you from installing it to a first change. Register your first volume and check the Logbook:

```bash
logbook init private ~/logbook/private   # example path, outside the Logbook root
logbook check
```

There is no default volume. Register a volume for each target repository group with `logbook init <name> <path>`, for example `logbook init work ~/logbook/example` and `logbook init private ~/logbook/private`; these paths are examples. The path is required. A relative path resolves against the current directory, and the registry stores the absolute path. A volume must not lie inside the Logbook root: `init` refuses such a path. To start syncing a new volume, pass an empty remote to `init --remote <url>`. To use an existing remote, run `logbook clone <name> <path> --remote <url>`. Each volume can have a different remote. With exactly one registered volume, `new` and `next` use it when you omit `--volume`. With an upstream, writes pull and push their volume. By default, reads sync each volume at most once per 30 seconds: they fast-forward, or rebase and check diverged local commits before pushing. A dirty volume is not rebased or pushed. A held lock skips sync without a warning; other failures leave the local state visible and produce a warning. The Logbook never force-pushes. `NAUTILUS_LOGBOOK_SYNC_INTERVAL` changes the interval, and `off` turns read syncing off. `logbook sync` syncs every volume at once.

To set up another machine, clone each volume from its remote and check the Logbook:

```bash
logbook clone <name> ~/logbook/<name> --remote <remote>   # example path, outside the Logbook root
logbook check
```

Repeat the first two commands for each volume. Do not copy the registry between machines. It is local to each machine and lives at `${XDG_CONFIG_HOME:-~/.config}/nautilus-logbook/volumes.toml`; `XDG_CONFIG_HOME` counts only when it is an absolute path, otherwise the folder is `~/.config`. A registry that an earlier version kept in `local/volumes.toml` of the Logbook root is copied there automatically by the first command, with one warning; the old file stays and can be deleted afterwards.

## Development setup

To change the Logbook, work in a checkout. This needs Node 26 or later:

```bash
git clone https://github.com/manuelstolze/nautilus-logbook.git
cd nautilus-logbook
npm ci
npm run check
node bin/logbook.js --version
```

Run the checkout's command with `node bin/logbook.js`. Where a caller of `logbook` supports a `NAUTILUS_*` override for the command, you can point that override at the checkout's `bin/logbook.js` instead. Do not put the checkout on `PATH`, and do not use `npm link`: the `logbook` on `PATH` stays the one Homebrew installed.

Claude Code skill links are tracked in `.claude/skills/` and point to the skills in `.agents/skills/`. To add a link for a new skill, run:

```bash
ln -s ../../.agents/skills/<path> .claude/skills/<name>
```

On Windows, before cloning, turn on Developer Mode and run `git config --global core.symlinks true`. Otherwise, Git checks out symlinks as text files.

## Rules

[CONSTITUTION.md](CONSTITUTION.md) holds the Logbook's mandatory rules, including what the Logbook is and is not responsible for.

## Support

- Fixes go only into the latest release.
- Issues and pull requests are reviewed as time allows. There is no response-time promise.
- The [LICENSE](LICENSE) states the terms of use, [SECURITY.md](SECURITY.md) explains how to report a vulnerability privately, and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) sets the rules for the community.

## More

- [docs/getting-started.md](docs/getting-started.md): from installing to a first change.

- [docs/structure.md](docs/structure.md): layout, document fields, statuses, the flow, and the `logbook` command in detail.
- [CONSTITUTION.md](CONSTITUTION.md): the mandatory rules.
- [GLOSSARY.md](GLOSSARY.md): the terms the Logbook uses.
- [CONTRIBUTING.md](CONTRIBUTING.md): how to change the Logbook.
