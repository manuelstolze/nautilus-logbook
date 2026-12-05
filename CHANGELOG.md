# Changelog

## 2.3.0

- `logbook init <name> <path>` requires the path; without it, `init` fails with the error code `usage`.
- A relative path resolves against the current directory, and the volume registry stores the absolute path.
- A volume must not lie inside the Logbook root: `init` refuses the root itself and any path inside it, also through `..` or a symbolic link, with the error code `usage`, and creates or registers nothing.
- `logbook volumes --json` reports `inside_logbook_root` for each volume, and the text output prints a warning line for each volume inside the Logbook root. Such a volume still works with every command.
