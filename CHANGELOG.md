# Changelog

## 2.4.0

- The volume registry moves to the config folder: `${XDG_CONFIG_HOME:-~/.config}/nautilus-logbook/volumes.toml`. `XDG_CONFIG_HOME` counts only when it is an absolute path; otherwise the folder is `~/.config`. The registry no longer depends on where the Logbook is installed.
- The first command that loads the registry copies an existing `local/volumes.toml` of the Logbook root to the new location, once, and prints one warning that names the new file. The copy checks the old file first and is written through a temporary file. The old file is never changed or deleted, and it is not read again once the new file exists; it can be deleted afterwards.
- Every registry write goes through a temporary file and a rename, and creates the config folder when it is missing.
- Registry error messages name the registry file's path.
- No command, option, output field, or error code changes.

## 2.3.1

- Internal fixes and documentation changes; the command contract is unchanged.

## 2.3.0

- `logbook init <name> <path>` requires the path; without it, `init` fails with the error code `usage`.
- A relative path resolves against the current directory, and the volume registry stores the absolute path.
- A volume must not lie inside the Logbook root: `init` refuses the root itself and any path inside it, also through `..` or a symbolic link, with the error code `usage`, and creates or registers nothing.
- `logbook volumes --json` reports `inside_logbook_root` for each volume, and the text output prints a warning line for each volume inside the Logbook root. Such a volume still works with every command.
