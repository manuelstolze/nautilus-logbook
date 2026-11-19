import type { CheckResult } from "../commands/check.ts";
import type { ListResult } from "../commands/list.ts";
import type { NewOptions } from "../commands/new.ts";
import type { NextOptions, NextResult } from "../commands/next.ts";
import type { ShowDocumentResult, ShowResult } from "../commands/show.ts";
import type { SyncResult } from "../commands/sync-command.ts";
import type { InitVolumeResult, ListVolumesResult } from "../commands/volume-admin.ts";
import { DEFAULT_SYNC_SETTING, type SyncReport, type SyncSetting } from "../commands/sync.ts";
import type { WriteResult } from "../commands/write-flow.ts";
import { CommandError, DOCUMENTS, IMPLEMENTATION_FIELDS, STATUSES, type ChangeRecord, type DocumentKind } from "../domain/change.ts";
import type { ClaimValues, ImplementationValues } from "../domain/edits.ts";
import { exitCodeOf, LogbookError } from "../domain/errors.ts";
import type { ListFilters } from "../domain/records.ts";

// The terminal adapter: argument parsing, help text, and text or JSON output.

/** Where the CLI writes. The composition root connects it to the process. */
export type Output = { stdout(text: string): void; stderr(text: string): void };

export type Invocation = { json: boolean; help: boolean; args: string[] };

export type Command =
  | ({ name: "list" } & ListFilters)
  | { name: "show"; changeId: string; document?: DocumentKind }
  | ({ name: "next" } & NextOptions)
  | { name: "check" }
  | ({ name: "new" } & NewOptions)
  | { name: "write"; changeId: string; document: DocumentKind; fix?: string }
  | { name: "approve"; changeId: string; documents: string[] }
  | { name: "done"; changeId: string }
  | { name: "abandon"; changeId: string; reason?: string }
  | { name: "record"; changeId: string; values: ImplementationValues }
  | { name: "prerequisites"; changeId: string; prerequisites: string[] }
  | { name: "queue" | "unqueue" | "release"; changeId: string }
  | ({ name: "claim"; changeId: string } & ClaimValues)
  | { name: "sync" }
  | { name: "init"; volumeName: string; path?: string }
  | { name: "volumes" };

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
    "  init <name> [<path>]",
    "  volumes",
    "  list [--repo <id>] [--status <status>] [--volume <name>]",
    "  show <change-id> [--document <spec|plan|tasks>]",
    "  next <key> [--repo <id> --slug <slug>] [--volume <name>]",
    "  check",
    "  new <key> --repo <id> --slug <slug> --title <title> [--ticket <ID>] [--volume <name>]",
    "  write <change-id> <spec|plan|tasks> [--fix <what>]  (body on standard input)",
    "  approve <change-id> <spec plan|tasks>",
    "  done <change-id>",
    "  abandon <change-id> --reason <reason>",
    "  record <change-id> [--remote <url>] [--branch <name>] [--merge-request <url>] [--merge-request-status <status>] [--harness-type <name>]",
    "  prerequisites <change-id> [<change-id>...]",
    "  queue <change-id>",
    "  unqueue <change-id>",
    "  claim <change-id> --machine <name> [--remote <url>] [--branch <name>]",
    "  release <change-id>",
    "  sync",
  ].join("\n");
}

export function parseListOptions(args: string[]): ListFilters {
  const options: ListFilters = {};
  for (let index = 0; index < args.length; index += 1) {
    const option = args[index];
    const value = args[index + 1];
    if (option !== "--repo" && option !== "--status" && option !== "--volume") throw new CommandError(`unknown list option: ${option}`, "usage");
    if (!value || value.startsWith("--")) throw new CommandError(`missing value for ${option}`, "usage");
    if (option === "--repo") options.repository = value;
    else if (option === "--volume") options.volume = value;
    else {
      const allStatuses = new Set(Object.values(STATUSES).flatMap((set) => [...set]));
      if (!allStatuses.has(value as never)) throw new CommandError(`invalid status filter: ${value}`, "usage");
      options.status = value;
    }
    index += 1;
  }
  return options;
}

export function parseNextOptions(args: string[]): NextOptions {
  const [key, ...rest] = args;
  if (!key || key.startsWith("--")) throw new CommandError("next requires a key", "usage");
  const options: NextOptions = { key };
  for (let index = 0; index < rest.length; index += 1) {
    const option = rest[index];
    const value = rest[index + 1];
    if (option !== "--repo" && option !== "--slug" && option !== "--volume") throw new CommandError(`unknown next option: ${option}`, "usage");
    if (!value || value.startsWith("--")) throw new CommandError(`missing value for ${option}`, "usage");
    if (option === "--repo") options.repository = value;
    else if (option === "--slug") options.slug = value;
    else options.volume = value;
    index += 1;
  }
  if ((options.repository === undefined) !== (options.slug === undefined)) {
    throw new CommandError("next needs both --repo and --slug, or neither", "usage");
  }
  return options;
}

/** Parses `--name value` options. Throws for an unknown option, a repeated one, or one without a value. */
function parseOptions(command: string, args: string[], names: string[]): Record<string, string> {
  const options: Record<string, string> = {};
  for (let index = 0; index < args.length; index += 2) {
    const option = args[index];
    const value = args[index + 1];
    if (!option.startsWith("--") || !names.includes(option.slice(2))) throw new CommandError(`unknown ${command} option: ${option}`, "usage");
    if (value === undefined || value.startsWith("--")) throw new CommandError(`missing value for ${option}`, "usage");
    if (option.slice(2) in options) throw new CommandError(`${option} given twice`, "usage");
    options[option.slice(2)] = value;
  }
  return options;
}

function parseDocument(value: string): DocumentKind {
  if (!DOCUMENTS.includes(value as DocumentKind)) throw new CommandError(`invalid document: ${value} (expected spec, plan, or tasks)`, "usage");
  return value as DocumentKind;
}

/** The leading positional arguments of a command, before its options. */
function positionals(args: string[]): { values: string[]; rest: string[] } {
  const index = args.findIndex((argument) => argument.startsWith("--"));
  return index === -1 ? { values: args, rest: [] } : { values: args.slice(0, index), rest: args.slice(index) };
}

export function parseShowOptions(args: string[]): Extract<Command, { name: "show" }> {
  const { values, rest } = positionals(args);
  if (values.length !== 1) throw new CommandError("show requires <change-id>", "usage");
  const options = parseOptions("show", rest, ["document"]);
  return {
    name: "show",
    changeId: values[0],
    ...(options.document === undefined ? {} : { document: parseDocument(options.document) }),
  };
}

export function parseNewOptions(args: string[]): NewOptions {
  const { values, rest } = positionals(args);
  if (values.length !== 1) throw new CommandError("new requires a key", "usage");
  const options = parseOptions("new", rest, ["repo", "slug", "title", "ticket", "volume"]);
  if (options.repo === undefined || options.slug === undefined) throw new CommandError("new needs --repo, --slug, and --title", "usage");
  return { key: values[0], repository: options.repo, slug: options.slug, title: options.title, ticket: options.ticket, volume: options.volume };
}

/** Parses `<change-id>` with the given number of further positional arguments and options. */
function parseChangeCommand(
  command: string,
  args: string[],
  usage: string,
  options: string[],
  accepts: (count: number) => boolean,
): { changeId: string; values: string[]; options: Record<string, string> } {
  const { values, rest } = positionals(args);
  if (values.length === 0 || !accepts(values.length - 1)) throw new CommandError(`${command} requires ${usage}`, "usage");
  return { changeId: values[0], values: values.slice(1), options: parseOptions(command, rest, options) };
}

/** Parses a command and its arguments, without `--json`. Throws on invalid input. */
export function parseCommand(args: string[]): Command {
  const [command, ...commandArgs] = args;
  if (command === "init") {
    if (commandArgs.length < 1 || commandArgs.length > 2 || commandArgs[0].startsWith("--")) throw new CommandError("init requires <name> [<path>]", "usage");
    return { name: "init", volumeName: commandArgs[0], ...(commandArgs[1] === undefined ? {} : { path: commandArgs[1] }) };
  }
  if (command === "volumes") {
    if (commandArgs.length > 0) throw new CommandError("volumes takes no arguments", "usage");
    return { name: "volumes" };
  }
  if (command === "list") return { name: "list", ...parseListOptions(commandArgs) };
  if (command === "show") return parseShowOptions(commandArgs);
  if (command === "next") return { name: "next", ...parseNextOptions(commandArgs) };
  if (command === "check") {
    if (commandArgs.length > 0) throw new CommandError("check takes no arguments", "usage");
    return { name: "check" };
  }
  if (command === "new") return { name: "new", ...parseNewOptions(commandArgs) };
  if (command === "write") {
    const parsed = parseChangeCommand("write", commandArgs, "<change-id> <spec|plan|tasks>", ["fix"], (count) => count === 1);
    return { name: "write", changeId: parsed.changeId, document: parseDocument(parsed.values[0]), fix: parsed.options.fix };
  }
  if (command === "approve") {
    const parsed = parseChangeCommand("approve", commandArgs, "<change-id> <spec plan|tasks>", [], (count) => count > 0);
    return { name: "approve", changeId: parsed.changeId, documents: parsed.values };
  }
  if (command === "done") {
    return { name: "done", changeId: parseChangeCommand("done", commandArgs, "<change-id>", [], (count) => count === 0).changeId };
  }
  if (command === "abandon") {
    const parsed = parseChangeCommand("abandon", commandArgs, "<change-id>", ["reason"], (count) => count === 0);
    return { name: "abandon", changeId: parsed.changeId, reason: parsed.options.reason };
  }
  if (command === "record") {
    const parsed = parseChangeCommand("record", commandArgs, "<change-id>", [...IMPLEMENTATION_FIELDS], (count) => count === 0);
    return { name: "record", changeId: parsed.changeId, values: parsed.options };
  }
  if (command === "prerequisites") {
    const parsed = parseChangeCommand("prerequisites", commandArgs, "<change-id> [<change-id>...]", [], () => true);
    return { name: "prerequisites", changeId: parsed.changeId, prerequisites: parsed.values };
  }
  if (command === "queue" || command === "unqueue" || command === "release") {
    return { name: command, changeId: parseChangeCommand(command, commandArgs, "<change-id>", [], (count) => count === 0).changeId };
  }
  if (command === "claim") {
    const parsed = parseChangeCommand("claim", commandArgs, "<change-id>", ["machine", "remote", "branch"], (count) => count === 0);
    const { machine, remote, branch } = parsed.options;
    if (machine === undefined) throw new CommandError("claim needs --machine", "usage");
    if (remote !== undefined && branch === undefined) throw new CommandError("claim needs --branch with --remote", "usage");
    return {
      name: "claim",
      changeId: parsed.changeId,
      machine,
      ...(remote === undefined ? {} : { remote }),
      ...(branch === undefined ? {} : { branch }),
    };
  }
  if (command === "sync") {
    if (commandArgs.length > 0) throw new CommandError("sync takes no arguments", "usage");
    return { name: "sync" };
  }
  throw new CommandError(`unknown command: ${command}`, "usage");
}

export function formatRecord(record: ChangeRecord, includePaths = false): string {
  const label = `${record.repository}/${record.id}-${record.slug}`;
  const documents = DOCUMENTS.map((name) => {
    const document = record.documents[name];
    return includePaths
      ? `${name}=${document.status}:${document.path}`
      : `${name}=${document.status}`;
  });
  return `${record.volume}:${label} ${documents.join(" ")}`;
}

function writeJson(output: Output, value: unknown): void {
  output.stdout(`${JSON.stringify(value)}\n`);
}

/** The sync setting from `NAUTILUS_LOGBOOK_SYNC_INTERVAL`: seconds, or `off`. */
export function parseSyncSetting(value: string | undefined): SyncSetting {
  if (value === undefined || value === "") return DEFAULT_SYNC_SETTING;
  if (value === "off") return { type: "off" };
  if (/^[0-9]+$/.test(value)) return { type: "interval", seconds: Number(value) };
  throw new CommandError(`NAUTILUS_LOGBOOK_SYNC_INTERVAL must be a number of seconds or off, not '${value}'`, "usage");
}

/** Reads a stream, such as standard input, to its end as UTF-8 text. */
export async function readText(stream: AsyncIterable<Uint8Array | string>): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

/** Today's date in the local time zone, as YYYY-MM-DD. */
export function today(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Writes sync warnings to standard error. */
export function renderSyncWarnings(output: Output, warnings: string[]): void {
  for (const warning of warnings) output.stderr(`WARNING: ${warning}\n`);
}

/** The sync object of the JSON output, only when something was pulled, pushed, or failed. */
function syncJson(report: SyncReport | null): { sync?: SyncReport } {
  return report && (report.pulled || report.pushed || report.warnings.length > 0) ? { sync: report } : {};
}

export function renderWrite(output: Output, json: boolean, result: WriteResult): number {
  const { changeId, volume, documents, statuses, commit, sync } = result;
  if (json) {
    writeJson(output, { id: changeId, volume, documents, statuses, commit, ...syncJson(sync) });
    return result.exitCode;
  }
  renderSyncWarnings(output, sync?.warnings ?? []);
  const words = [changeId, `volume=${volume}`, ...Object.entries(statuses).map(([kind, status]) => `${kind}=${status}`)];
  words.push(commit === null ? "no change" : `commit ${commit.slice(0, 7)}`);
  if (sync?.pulled) words.push("pulled");
  if (sync?.pushed) words.push("pushed");
  output.stdout(`${words.join(" ")}\n`);
  return result.exitCode;
}

export function renderSync(output: Output, json: boolean, result: SyncResult): number {
  if (json) writeJson(output, { volumes: result.volumes, warnings: result.warnings });
  else {
    renderSyncWarnings(output, result.warnings);
    for (const volume of result.volumes) output.stdout(`${volume.volume}: ${volume.outcome}\n`);
    if (result.volumes.length === 0) output.stdout("No volumes registered.\n");
  }
  return result.exitCode;
}

export function renderShowDocument(output: Output, json: boolean, result: ShowDocumentResult): number {
  const { changeId, document, frontmatter, body, text } = result;
  if (json) writeJson(output, { id: changeId, volume: result.volume, document, frontmatter, body });
  else output.stdout(text);
  return result.exitCode;
}

export function renderInitVolume(output: Output, json: boolean, result: InitVolumeResult): number {
  if (json) writeJson(output, { name: result.name });
  else output.stdout(`Registered volume ${result.name}\n`);
  return result.exitCode;
}

export function renderVolumes(output: Output, json: boolean, result: ListVolumesResult): number {
  if (json) writeJson(output, result.volumes);
  else if (result.volumes.length === 0) output.stdout("No volumes registered.\n");
  else for (const volume of result.volumes) {
    output.stdout(`${volume.name} repositories=${volume.repositories} changes=${volume.changes} git=${volume.is_git_repository ? "yes" : "no"} upstream=${volume.has_upstream ? "yes" : "no"}\n`);
  }
  return result.exitCode;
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
  if (json) writeJson(output, { ...result.record, remote_location: result.remote_location });
  else output.stdout(`${formatRecord(result.record, true)}\n`);
  return result.exitCode;
}

export function renderNext(output: Output, json: boolean, result: NextResult): number {
  const { key, next, path, volume } = result;
  if (path === undefined) {
    if (json) writeJson(output, { key, next, ...(volume === undefined ? {} : { volume }) });
    else output.stdout(`${next}${volume === undefined ? "" : ` ${volume}`}\n`);
  } else if (json) writeJson(output, { key, next, volume, path });
  else output.stdout(`${next} ${volume}:${path}\n`);
  return result.exitCode;
}

export function renderCheck(output: Output, json: boolean, result: CheckResult, syncWarnings: string[] = []): number {
  const { ok, errors, warnings } = result;
  if (json) writeJson(output, { ok, errors, warnings: [...warnings, ...syncWarnings] });
  else {
    renderSyncWarnings(output, syncWarnings);
    for (const warning of warnings) output.stdout(`WARNING: ${warning}\n`);
    if (ok) output.stdout("OK: Logbook is valid\n");
    else for (const error of errors) output.stdout(`ERROR: ${error}\n`);
  }
  return result.exitCode;
}

/**
 * Writes a failure as a typed error object with `--json`, or as prose on
 * standard error, and returns its category's exit code. An error that is not
 * a Logbook error is external.
 */
export function renderError(output: Output, json: boolean, error: unknown): number {
  const typed = error instanceof LogbookError
    ? error
    : new LogbookError("external", error instanceof Error ? error.message : String(error));
  if (json) writeJson(output, { error: { code: typed.code, message: typed.message, details: typed.details } });
  else output.stderr(`ERROR: ${typed.message}\n`);
  return exitCodeOf(typed.code);
}
