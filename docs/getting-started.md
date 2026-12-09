# Getting started

This guide takes you from installing the Logbook to a first checked change. It covers the first machine and every further machine that uses the same volume.

The examples use the volume name `work`, the repository ID `shop-storefront`, the change key `ABC`, and the remote `https://example.com/logbook-work.git`. Replace them with your own names. The output shown is what Logbook prints; commit hashes differ on your machine.

## Before you start

You need:

- **Homebrew**; SSH is not needed to install the Logbook. Homebrew installs the Node that `logbook` runs on.
- **Git** on `PATH`.
- **Optionally, an empty Git remote for the volume**, for example a new repository on your Git host with no README and no first commit. Without a remote, the volume works locally but does not sync between machines. Do not put credentials in the remote URL; use your usual Git credential setup.

The Logbook keeps its data in volumes. A volume is its own Git repository that holds your change documents. You choose where each volume lives: any folder outside the Logbook root, the folder that holds the Logbook's own files. The volume registry stays on your machine, in your config folder at `${XDG_CONFIG_HOME:-~/.config}/nautilus-logbook/volumes.toml`, independent of where the Logbook is installed. A registry that an earlier version kept in `local/volumes.toml` of the Logbook root is copied there automatically, once, by the first command; the old file stays and can be deleted afterwards. See [docs/structure.md](structure.md) for the layout.

## Install the Logbook

Add and trust the public tap `manuelstolze/nautilus`. The [tap repository](https://github.com/manuelstolze/homebrew-nautilus) is a reference; these steps are complete without its README:

```bash
brew tap manuelstolze/nautilus
brew trust --tap manuelstolze/nautilus
```

Then install the command:

```bash
brew install manuelstolze/nautilus/nautilus-logbook
logbook --version
```

`logbook --version` prints the version, for example `logbook 0.1.1`.

Update it with `brew upgrade nautilus-logbook`, and remove it with `brew uninstall nautilus-logbook`.

If you linked `logbook` from a checkout before, remove the old `~/.local/bin/logbook` link, before or after installing with Homebrew; otherwise it can shadow the installed command. Check with `ls -l ~/.local/bin/logbook` that it is your link, delete it with `rm ~/.local/bin/logbook`, and open a new shell.

Before you register a volume, `logbook check` still succeeds. It warns that no volume exists, and that is not an error:

```text
WARNING: no volumes are registered. Create one with: logbook init <name> <path>
OK: Logbook is valid
```

## First machine

1. Create the volume. `logbook init <name> <path>` always needs a path. A relative path resolves against the current directory, and a volume must not lie inside the Logbook root. This guide uses `~/logbook/example` as an example path; choose any folder outside the Logbook root. To use the optional empty remote, pass it to `init`:

   ```bash
   logbook init work ~/logbook/example --remote https://example.com/logbook-work.git
   ```

   Logbook creates the volume, makes an initial commit, pushes it, and prints `Registered volume work`. Without a remote, run only `logbook init work ~/logbook/example`. Logbook then creates the folder and its Git repository itself.

2. Record the key of the repository the change targets. The repository ID, `shop-storefront` here, is the name of that repository, and `ABC` is its key:

   ```bash
   logbook key add ABC --repo shop-storefront
   ```

   Logbook creates the repository folder with its key record, `repository.toml`, commits it, and prints `shop-storefront volume=work key=ABC ranges=ABC:1- commit 2b5c0d1`. With a remote, the line ends with `pushed`. Every repository needs its key recorded once, before its first change.

3. Create a first change:

   ```bash
   logbook new ABC --repo shop-storefront --slug add-search --title "Add search to the storefront"
   ```

   Logbook fills the templates, commits them in the volume, and prints `ABC-0001 volume=work spec=draft plan=draft commit f80ee92`. With a remote, the line ends with `pushed`.

4. Write the specification. `logbook write` reads the document text from standard input:

   ```bash
   printf '# Specification: Add search to the storefront\n\n## Problem and outcome\n\nShoppers find products by name.\n' | logbook write ABC-0001 spec
   ```

   Logbook prints `ABC-0001 volume=work spec=draft plan=draft commit 7c7377e`. A real specification follows the template in `templates/spec.md`.

5. Check the Logbook and find the change again:

   ```bash
   logbook check
   logbook list
   logbook show ABC-0001 --document spec
   ```

   `check` prints `OK: Logbook is valid`. `list` prints `work:shop-storefront/ABC-0001-add-search spec=draft plan=draft tasks=missing`. `show` prints the document.

6. Confirm the registration:

   ```bash
   logbook volumes
   ```

   It prints one line per volume. The remote setup above prints `work repositories=0 changes=0 git=yes upstream=yes`. Without a remote it prints `upstream=no`. A volume cloned from an empty remote has no commit yet; `volumes` works after `logbook key add` creates its first commit.

7. When you approve a change, record it. Only the change owner approves; see [rule I of the constitution](../CONSTITUTION.md#i-only-the-change-owner-approves):

   ```bash
   logbook approve ABC-0001 spec plan
   ```

   Logbook prints `ABC-0001 volume=work spec=approved plan=approved commit cd61737`.

## Further machine

On every further machine, clone the volume from its remote instead of creating it. Install the Logbook first, as in [Install the Logbook](#install-the-logbook).

1. Clone and register the volume in one command:

   ```bash
   logbook clone work ~/logbook/example --remote https://example.com/logbook-work.git
   ```

   The path is an example, as on the first machine; any folder outside the Logbook root works. The remote must be reachable, and the target folder must be missing or empty.

2. Check the result:

   ```bash
   logbook check
   logbook list
   logbook volumes
   ```

   `check` prints `OK: Logbook is valid`, and `list` shows the changes that arrived with the clone.

Do not copy the registry between machines. Each machine keeps its own registry in its config folder. `logbook sync` syncs every volume at once; it prints `work: nothing to do` when the volume is up to date and `work: no remote` when it has no remote.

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

## Next steps

- Read [docs/structure.md](structure.md) for the layout, document fields, statuses, and every `logbook` command.
- Run `logbook describe --json` for the full command contract.
- Read [CONTRIBUTING.md](../CONTRIBUTING.md) before you change the Logbook itself.
- Specifying, planning, and implementing changes with an agent is the job of the public companion module [nautilus-bridge](https://github.com/manuelstolze/nautilus-bridge).
