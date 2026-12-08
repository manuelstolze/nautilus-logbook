# Changelog

## 0.1.0

- The version restarts at 0.1.0, after 2.3.2. The earlier numbers grew while Nautilus was private and say little about stability. The Logbook stays at 0.x until the public release, which 1.0.0 marks.
- The commands and their contract do not change with the restart. [CONTRIBUTING.md](./CONTRIBUTING.md#versions) says how versions move during 0.x.
- Earlier entries and tags stay as they are.

## 2.3.0

- `logbook init <name> <path>` requires the path; without it, `init` fails with the error code `usage`.
- A relative path resolves against the current directory, and the volume registry stores the absolute path.
- A volume must not lie inside the Logbook root: `init` refuses the root itself and any path inside it, also through `..` or a symbolic link, with the error code `usage`, and creates or registers nothing.
- `logbook volumes --json` reports `inside_logbook_root` for each volume, and the text output prints a warning line for each volume inside the Logbook root. Such a volume still works with every command.
