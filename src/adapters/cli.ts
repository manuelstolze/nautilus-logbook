import type { CheckResult } from "../commands/check.ts";
import type { ListResult } from "../commands/list.ts";
import type { NextOptions, NextResult } from "../commands/next.ts";
import type { ShowResult } from "../commands/show.ts";
import { CommandError, DOCUMENTS, STATUSES, type ChangeRecord } from "../domain/change.ts";
import type { ListFilters } from "../domain/records.ts";

// The terminal adapter: argument parsing, help text, and text or JSON output.

/** Where the CLI writes. The composition root connects it to the process. */
export type Output = { stdout(text: string): void; stderr(text: string): void };

export type Invocation = { json: boolean; help: boolean; args: string[] };

export type Command =
  | ({ name: "list" } & ListFilters)
  | { name: "show"; changeId: string }
  | ({ name: "next" } & NextOptions)
  | { name: "check" };

/** Splits off `--json` anywhere in the arguments and detects a request for help. */
export function readInvocation(argv: string[]): Invocation {
  const json = argv.includes("--json");
  const args = argv.filter((argument) => argument !== "--json");
  const help = args.length === 0 || args.includes("--help") || args.includes("-h");
  return { json, help, args };
}

export function helpText(): string {
  return [
    "Usage: logbook [--json] <command>",
    "Commands:",
    "  list [--repo <id>] [--status <status>]",
    "  show <change-id>",
    "  next <key> [--repo <id> --slug <slug>]",
    "  check",
  ].join("\n");
}

export function parseListOptions(args: string[]): ListFilters {
  const options: ListFilters = {};
  for (let index = 0; index < args.length; index += 1) {
    const option = args[index];
    const value = args[index + 1];
    if (option !== "--repo" && option !== "--status") throw new Error(`unknown list option: ${option}`);
    if (!value || value.startsWith("--")) throw new Error(`missing value for ${option}`);
    if (option === "--repo") options.repository = value;
    else {
      const allStatuses = new Set(Object.values(STATUSES).flatMap((set) => [...set]));
      if (!allStatuses.has(value as never)) throw new Error(`invalid status filter: ${value}`);
      options.status = value;
    }
    index += 1;
  }
  return options;
}

export function parseNextOptions(args: string[]): NextOptions {
  const [key, ...rest] = args;
  if (!key || key.startsWith("--")) throw new Error("next requires a key");
  const options: NextOptions = { key };
  for (let index = 0; index < rest.length; index += 1) {
    const option = rest[index];
    const value = rest[index + 1];
    if (option !== "--repo" && option !== "--slug") throw new Error(`unknown next option: ${option}`);
    if (!value || value.startsWith("--")) throw new Error(`missing value for ${option}`);
    if (option === "--repo") options.repository = value;
    else options.slug = value;
    index += 1;
  }
  if ((options.repository === undefined) !== (options.slug === undefined)) {
    throw new CommandError("next needs both --repo and --slug, or neither");
  }
  return options;
}

/** Parses a command and its arguments, without `--json`. Throws on invalid input. */
export function parseCommand(args: string[]): Command {
  const [command, ...commandArgs] = args;
  if (command === "list") return { name: "list", ...parseListOptions(commandArgs) };
  if (command === "show") {
    if (commandArgs.length !== 1) throw new Error("show requires <change-id>");
    return { name: "show", changeId: commandArgs[0] };
  }
  if (command === "next") return { name: "next", ...parseNextOptions(commandArgs) };
  if (command === "check") {
    if (commandArgs.length > 0) throw new Error("check takes no arguments");
    return { name: "check" };
  }
  throw new Error(`unknown command: ${command}`);
}

export function formatRecord(record: ChangeRecord, includePaths = false): string {
  const label = `${record.repository}/${record.id}-${record.slug}`;
  const documents = DOCUMENTS.map((name) => {
    const document = record.documents[name];
    return includePaths
      ? `${name}=${document.status}:${document.path}`
      : `${name}=${document.status}`;
  });
  return `${label} ${documents.join(" ")}`;
}

function writeJson(output: Output, value: unknown): void {
  output.stdout(`${JSON.stringify(value)}\n`);
}

export function renderHelp(output: Output): number {
  output.stdout(`${helpText()}\n`);
  return 0;
}

export function renderList(output: Output, json: boolean, result: ListResult): number {
  if (json) writeJson(output, result.records);
  else if (result.records.length === 0) output.stdout("No changes.\n");
  else for (const record of result.records) output.stdout(`${formatRecord(record)}\n`);
  return result.exitCode;
}

export function renderShow(output: Output, json: boolean, result: ShowResult): number {
  if (json) writeJson(output, result.record);
  else output.stdout(`${formatRecord(result.record, true)}\n`);
  return result.exitCode;
}

export function renderNext(output: Output, json: boolean, result: NextResult): number {
  const { key, next, path } = result;
  if (path === undefined) {
    if (json) writeJson(output, { key, next });
    else output.stdout(`${next}\n`);
  } else if (json) writeJson(output, { key, next, path });
  else output.stdout(`${next} ${path}\n`);
  return result.exitCode;
}

export function renderCheck(output: Output, json: boolean, result: CheckResult): number {
  const { ok, errors, warnings } = result;
  if (json) writeJson(output, { ok, errors, warnings });
  else {
    for (const warning of warnings) output.stdout(`WARNING: ${warning}\n`);
    if (ok) output.stdout("OK: Logbook is valid\n");
    else for (const error of errors) output.stdout(`ERROR: ${error}\n`);
  }
  return result.exitCode;
}

export function renderError(output: Output, json: boolean, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  if (json) writeJson(output, { error: message });
  else output.stderr(`ERROR: ${message}\n`);
}
