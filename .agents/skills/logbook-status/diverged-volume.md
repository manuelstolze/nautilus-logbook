# Resolving a diverged volume

Only the change owner runs these steps, never an agent. An agent stops, names the volume and the warning, and shows the change owner this file.

A volume diverges when its local commits and its remote both have commits the other lacks. The Logbook rebases once by itself. When that rebase conflicts, it aborts the rebase and leaves the volume as it was.

1. Find the volume's path in the volume registry, `${XDG_CONFIG_HOME:-~/.config}/nautilus-logbook/volumes.toml`. Make sure no `logbook` command is running.
2. Run `git -C <volume> status`. If a rebase is still in progress, run `git -C <volume> rebase --abort`.
3. Run `git -C <volume> fetch`, then `git -C <volume> log --oneline --left-right HEAD...@{upstream}` to see the local commits (`<`) and the remote commits (`>`).
4. Run `git -C <volume> rebase @{upstream}`. For each conflicting document, keep the text both sides meant, run `git -C <volume> add <document>`, and run `git -C <volume> rebase --continue`. To give up instead, run `git -C <volume> rebase --abort`.
5. Run `logbook check`. It must pass.
6. Run `logbook sync` to push the rebased commits. Never force-push.

If the resolved text changes the meaning of an approved document, the change owner sets it back to draft with `logbook write` without `--fix` and approves it again.
