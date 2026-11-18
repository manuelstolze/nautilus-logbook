# Migrate change data to volumes

This guide explains how to move the current `changes/` repository into a volume and move one target repository's changes to another volume. It does not run the migration. The change owner must do these steps after this change is merged.

## Before the move

1. Stop every Logbook or Bridge watcher that can write change documents.
2. Check that the old repository has no uncommitted changes:

   ```bash
   git -C changes status --short
   ```

3. Make a backup clone. Keep it until both volumes work on every machine:

   ```bash
   git clone --no-local changes /tmp/nautilus-logbook-changes-backup
   ```

4. Make sure `local/volumes/private` does not exist. Stop if it does. Pick another name or path rather than overwriting files.

## Move `changes/` to `private`

Move the repository folder. This keeps its Git history:

```bash
mkdir -p local/volumes
mv changes local/volumes/private
npm run logbook -- init private
npm run logbook -- check
```

`init` registers the existing Git repository. It does not make a commit. If the private volume has a remote, keep it or set the remote the change owner chose:

```bash
git -C local/volumes/private remote set-url origin <private-url>
git -C local/volumes/private push --set-upstream origin main
```

If the volume has no `origin` remote, add it first:

```bash
git -C local/volumes/private remote add origin <private-url>
git -C local/volumes/private push --set-upstream origin main
```

Replace `main` with the volume's branch name when it uses another branch.

## Move a target repository to `work`

The example moves `herdr-config` and `pi-config` with their history. Stop if the destination remote already has changes that are not in the filtered clone. Ask the change owner to combine those histories before you continue.

1. Make a fresh clone of the private volume. Keep the backup from the first section too.
2. Use `git filter-repo` to keep only the target repository folders:

   ```bash
   git clone --no-local --branch main local/volumes/private /tmp/nautilus-work-migration
   cd /tmp/nautilus-work-migration
   git filter-repo --path herdr-config/ --path pi-config/
   ```

3. Set the destination remote and push the filtered history. `git filter-repo` may remove the old `origin` remote, so add the new remote:

   ```bash
   git remote add origin <work-url>
   git push --set-upstream origin main
   ```

   Replace `main` with the source branch name when it is different. Create the work remote as an empty repository before the push.

4. Move the filtered clone into its local volume folder, then register it:

   ```bash
   cd <logbook-root>
   test ! -e local/volumes/work
   mv /tmp/nautilus-work-migration local/volumes/work
   npm run logbook -- init work
   npm run logbook -- check
   ```

5. Remove the moved repository folders from the private volume and commit that change:

   ```bash
   git -C local/volumes/private rm -r -- herdr-config pi-config
   git -C local/volumes/private commit -m "Remove repositories moved to work"
   git -C local/volumes/private push
   ```

## Optional history purge from `private`

The earlier commit in `private` still has the old folders. Keep them there unless the change owner asks to remove them from history.

> **Warning:** The next step rewrites the remote history. The force-push cannot be undone on the remote. Check the backup clone and coordinate with every user of `private` before you continue.

Use a new clone for the history rewrite:

```bash
git clone --no-local --branch main <private-url> /tmp/nautilus-private-purge
cd /tmp/nautilus-private-purge
git filter-repo --path herdr-config/ --path pi-config/ --invert-paths
git remote add origin <private-url>
git fetch origin main
```

Before the force-push, confirm again that the backup is safe and that nobody has pushed new commits. Then push the rewritten branch:

```bash
git push --force-with-lease origin main
```

Replace `main` with the private volume's branch name when it is different.

## Set up every other machine

Stop its watchers first. Clone both volumes into that machine's local folders, then register them:

```bash
mkdir -p local/volumes
git clone <private-url> local/volumes/private
git clone <work-url> local/volumes/work
npm run logbook -- init private local/volumes/private
npm run logbook -- init work local/volumes/work
npm run logbook -- check
```

The registry file `local/volumes.toml` is local to each Logbook checkout. Do not copy it between machines. Clone each volume from its remote and register it on that machine.
