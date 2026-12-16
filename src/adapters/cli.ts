import type { CheckResult } from "../commands/check.ts";
import type { KeyAddOptions, KeyAddResult } from "../commands/key-add.ts";
import type { KeyChangeOptions, KeyChangeResult } from "../commands/key-change.ts";
import type { KeyListFilters, KeyListResult } from "../commands/key-list.ts";
import type { ListResult } from "../commands/list.ts";
import type { NewOptions } from "../commands/new.ts";
import type { NextOptions, NextResult } from "../commands/next.ts";
import type { ShowDocumentResult, ShowResult } from "../commands/show.ts";
import type { SyncResult } from "../commands/sync-command.ts";
import type { CloneVolumeResult, InitVolumeResult, ListVolumesResult } from "../commands/volume-admin.ts";
import { DEFAULT_SYNC_SETTING, type SyncReport, type SyncSetting } from "../commands/sync.ts";
import type { WriteResult } from "../commands/write-flow.ts";
import {
  CHANGE_ID,
  CommandError,
  DOCUMENTS,
  HARNESS_MODEL,
  HARNESS_TYPE,
  IMPLEMENTATION_FIELDS,
  KEY,
  MACHINE,
  MERGE_REQUEST_STATUSES,
  STATUSES,
  TICKET,
  type ChangeRecord,
  type DocumentKind,
} from "../domain/change.ts";
import type { ClaimValues, RecordValues } from "../domain/edits.ts";
import type { KeyRange } from "../domain/key-record.ts";
import { ERROR_CATEGORIES, ERROR_CODES, exitCodeOf, LogbookError, type ErrorCode } from "../domain/errors.ts";
import type { ListFilters } from "../domain/records.ts";

// The terminal adapter: argument parsing, help text, and text or JSON output.

/** Where the CLI writes. The composition root connects it to the process. */
export type Output = { stdout(text: string): void; stderr(text: string): void };

export type Invocation = { json: boolean; help: boolean; version: boolean; args: string[] };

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
  | { name: "record"; changeId: string; values: RecordValues }
  | { name: "prerequisites"; changeId: string; prerequisites: string[] }
  | { name: "queue"; changeId: string; machine?: string }
  | { name: "unqueue" | "release"; changeId: string }
  | ({ name: "claim"; changeId: string } & ClaimValues)
  | { name: "sync" }
  | { name: "init"; volumeName: string; path: string; remote?: string }
  | { name: "clone"; volumeName: string; path: string; remote: string }
  | { name: "volumes" }
  | ({ name: "key add" } & KeyAddOptions)
  | ({ name: "key change" } & KeyChangeOptions)
  | ({ name: "key list" } & KeyListFilters)
  | { name: "describe" };

/** Splits off `--json` anywhere in the arguments and detects a request for help or for the version. */
export function readInvocation(argv: string[]): Invocation {
  const json = argv.includes("--json");
  const args = argv.filter((argument) => argument !== "--json");
  const help = args.length === 0 || args.includes("--help") || args.includes("-h");
  const version = args.length === 1 && args[0] === "--version";
  return { json, help, version, args };
}

export function parseListOptions(args: string[]): ListFilters {
  const options: ListFilters = {};
  for (let index = 0; index < args.length; index += 1) {
    const option = args[index];
    const value = args[index + 1];
    if (option !== "--repo" && option !== "--status" && option !== "--volume")
      throw new CommandError(`unknown list option: ${option}`, "usage");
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
    if (option !== "--repo" && option !== "--slug" && option !== "--volume")
      throw new CommandError(`unknown next option: ${option}`, "usage");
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
    if (!option.startsWith("--") || !names.includes(option.slice(2)))
      throw new CommandError(`unknown ${command} option: ${option}`, "usage");
    if (value === undefined || value.startsWith("--")) throw new CommandError(`missing value for ${option}`, "usage");
    if (option.slice(2) in options) throw new CommandError(`${option} given twice`, "usage");
    options[option.slice(2)] = value;
  }
  return options;
}

function parseDocument(value: string): DocumentKind {
  if (!DOCUMENTS.includes(value as DocumentKind))
    throw new CommandError(`invalid document: ${value} (expected spec, plan, or tasks)`, "usage");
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

function parseVolumeSetup(
  command: string,
  args: string[],
  remoteRequired: true,
): {
  volumeName: string;
  path: string;
  remote: string;
};
function parseVolumeSetup(
  command: string,
  args: string[],
  remoteRequired: false,
): {
  volumeName: string;
  path: string;
  remote?: string;
};
function parseVolumeSetup(
  command: string,
  args: string[],
  remoteRequired: boolean,
): {
  volumeName: string;
  path: string;
  remote?: string;
} {
  const { values, rest } = positionals(args);
  if (values.length !== 2) throw new CommandError(`${command} requires <name> <path>`, "usage");
  const options = parseOptions(command, rest, ["remote"]);
  if (remoteRequired && options.remote === undefined) throw new CommandError(`${command} needs --remote`, "usage");
  return {
    volumeName: values[0],
    path: values[1],
    ...(options.remote === undefined ? {} : { remote: options.remote }),
  };
}

export function parseNewOptions(args: string[]): NewOptions {
  const { values, rest } = positionals(args);
  if (values.length !== 1) throw new CommandError("new requires a key", "usage");
  const options = parseOptions("new", rest, ["repo", "slug", "title", "ticket", "volume"]);
  if (options.repo === undefined || options.slug === undefined)
    throw new CommandError("new needs --repo, --slug, and --title", "usage");
  return {
    key: values[0],
    repository: options.repo,
    slug: options.slug,
    title: options.title,
    ticket: options.ticket,
    volume: options.volume,
  };
}

/** Removes a flag without a value, such as `--reuse`, from the arguments and tells whether it was there. */
function takeFlag(args: string[], flag: string): { found: boolean; rest: string[] } {
  const rest = args.filter((argument) => argument !== flag);
  if (args.length - rest.length > 1) throw new CommandError(`${flag} given twice`, "usage");
  return { found: rest.length !== args.length, rest };
}

export function parseKeyAddOptions(args: string[]): KeyAddOptions {
  const reuse = takeFlag(args, "--reuse");
  const { values, rest } = positionals(reuse.rest);
  if (values.length !== 1) throw new CommandError("key add requires a key", "usage");
  const options = parseOptions("key add", rest, ["repo", "volume"]);
  if (options.repo === undefined) throw new CommandError("key add needs --repo", "usage");
  return {
    key: values[0],
    repository: options.repo,
    ...(options.volume === undefined ? {} : { volume: options.volume }),
    ...(reuse.found ? { reuse: true } : {}),
  };
}

export function parseKeyChangeOptions(args: string[]): KeyChangeOptions {
  const reuse = takeFlag(args, "--reuse");
  const { values, rest } = positionals(reuse.rest);
  if (values.length !== 1) throw new CommandError("key change requires a key", "usage");
  const options = parseOptions("key change", rest, ["repo"]);
  if (options.repo === undefined) throw new CommandError("key change needs --repo", "usage");
  return { key: values[0], repository: options.repo, ...(reuse.found ? { reuse: true } : {}) };
}

export function parseKeyListOptions(args: string[]): KeyListFilters {
  const options = parseOptions("key list", args, ["repo", "volume"]);
  return {
    ...(options.repo === undefined ? {} : { repository: options.repo }),
    ...(options.volume === undefined ? {} : { volume: options.volume }),
  };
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
  if (values.length === 0 || !accepts(values.length - 1))
    throw new CommandError(`${command} requires ${usage}`, "usage");
  return { changeId: values[0], values: values.slice(1), options: parseOptions(command, rest, options) };
}

/** A JSON Schema, as `describe` prints it. */
export type JsonSchema = { [key: string]: unknown };

/**
 * One command of the Logbook. The parser, the help text, and `describe` read
 * this table, so a command exists in all three or in none.
 */
export type CommandSpec = {
  name: Command["name"];
  /** The help line after the command name. */
  usage: string;
  summary: string;
  /** The positional arguments as a JSON Schema array. */
  arguments: JsonSchema;
  /** The `--name value` options as a JSON Schema object. */
  options: JsonSchema;
  /** The fields of the `--json` output. */
  output: { type: "object" | "array"; fields: Record<string, string> };
  errors: ErrorCode[];
  parse(args: string[]): Command;
};

const CHANGE_ID_SCHEMA: JsonSchema = {
  type: "string",
  title: "change-id",
  description: "a change ID, <KEY>-<NNNN>",
  pattern: CHANGE_ID.source,
};
const DOCUMENT_SCHEMA: JsonSchema = { type: "string", title: "document", enum: [...DOCUMENTS] };
const ALL_STATUSES = [...new Set(Object.values(STATUSES).flatMap((set) => [...set]))].sort();

/** Positional arguments: fixed items, then optional ones, then any number of `rest`. */
function positionalSchema(required: JsonSchema[], optional: JsonSchema[] = [], rest?: JsonSchema): JsonSchema {
  const items = [...required, ...optional];
  return {
    type: "array",
    prefixItems: items,
    items: rest ?? false,
    minItems: required.length,
    ...(rest === undefined ? { maxItems: items.length } : {}),
  };
}

/** Options given as `--name value`. */
function optionsSchema(properties: Record<string, JsonSchema> = {}, required: string[] = []): JsonSchema {
  return { type: "object", properties, required, additionalProperties: false };
}

const text = (description: string): JsonSchema => ({ type: "string", description });

const RECORD_FIELDS: Record<string, string> = {
  id: "the change ID under the repository's current key",
  former_ids: "the change's former IDs under the repository's former keys, oldest first; empty without a key change",
  volume: "the volume that holds the change",
  key: "the repository's current key",
  ticket: "the ticket, or null",
  remote: "the target repository's remote, or null",
  branch: "the implementation branch, or null",
  merge_request: "the merge request URL, or null",
  merge_request_status: "the merge request status, or null",
  harness_type: "the implementation agent's harness type, or null",
  harness_model: "the harness model, or null",
  review_request: "whether the change requests an advisory review",
  prerequisites: "the prerequisite change IDs, each with its specification status or null",
  queued: "whether the change is queued",
  claimed_by: "the machine that claimed the change, or null",
  target_machine: "the target machine for a queued change, or null",
  repository: "the target repository ID",
  number: "the change number",
  slug: "the change slug",
  path: "the change folder, relative to its volume; it keeps the key the change was created with",
  documents: "each document's status and path relative to the volume",
};
const WRITE_FIELDS: Record<string, string> = {
  id: "the change ID",
  volume: "the volume that holds the change",
  documents: "the documents the command changed",
  statuses: "the status of each document after the command",
  commit: "the new commit, or null when nothing changed",
  sync: "what the sync pulled, pushed, or warned about, when anything",
  warnings:
    "advice about the written documents, such as oversized or repeated tasks in a task list; empty when there is none",
};
const KEY_RECORD_FIELDS: Record<string, string> = {
  repository: "the target repository ID",
  volume: "the volume that holds the repository",
  key: "the repository's current key",
  ranges: "the key ranges, each with its key, first change number, and last change number or null when open",
};
const READ_ERRORS: ErrorCode[] = ["usage", "external"];
const CHANGE_WRITE_ERRORS: ErrorCode[] = [
  "usage",
  "change-not-found",
  "not-found",
  "refused",
  "invalid-document",
  "push-rejected",
  "external",
];

/** A command that takes no arguments. */
function bare(name: "check" | "sync" | "volumes" | "describe"): (args: string[]) => Command {
  return (args) => {
    if (args.length > 0) throw new CommandError(`${name} takes no arguments`, "usage");
    return { name };
  };
}

/** A write command that takes only `<change-id>`. */
function changeOnly(name: "done" | "queue" | "unqueue" | "release"): (args: string[]) => Command {
  return (args) => ({
    name,
    changeId: parseChangeCommand(name, args, "<change-id>", [], (count) => count === 0).changeId,
  });
}

export const COMMANDS: CommandSpec[] = [
  {
    name: "init",
    usage: "<name> <path> [--remote <url>]",
    summary: "Registers a volume and initializes Git in it; with --remote it pushes an initial commit.",
    arguments: positionalSchema([
      { ...text("the volume name, lowercase kebab-case"), title: "name" },
      {
        ...text("the volume folder outside the Logbook root; a relative path resolves against the current directory"),
        title: "path",
      },
    ]),
    options: optionsSchema({ remote: text("the remote URL to set as origin and push to") }),
    output: { type: "object", fields: { name: "the registered volume" } },
    errors: ["usage", "refused", "remote-has-commits", "remote-mismatch", "remote-unreachable", "external"],
    parse: (args) => ({ name: "init", ...parseVolumeSetup("init", args, false) }),
  },
  {
    name: "clone",
    usage: "<name> <path> --remote <url>",
    summary: "Clones and registers a volume from a remote.",
    arguments: positionalSchema([
      { ...text("the volume name, lowercase kebab-case"), title: "name" },
      {
        ...text("the volume folder outside the Logbook root; a relative path resolves against the current directory"),
        title: "path",
      },
    ]),
    options: optionsSchema({ remote: text("the remote URL to clone") }, ["remote"]),
    output: { type: "object", fields: { name: "the registered volume" } },
    errors: ["usage", "refused", "volume-not-empty", "remote-unreachable", "external"],
    parse: (args) => ({ name: "clone", ...parseVolumeSetup("clone", args, true) }),
  },
  {
    name: "volumes",
    usage: "",
    summary: "Lists the registered volumes with their sync state, without paths.",
    arguments: positionalSchema([]),
    options: optionsSchema(),
    output: {
      type: "array",
      fields: {
        name: "the volume name",
        repositories: "the number of target repositories",
        changes: "the number of changes",
        is_git_repository: "whether the volume is a Git repository",
        has_upstream: "whether the volume has an upstream",
        sync: "the sync state, ahead and behind counts, and seconds since the last fetch",
        inside_logbook_root: "whether the volume's path is the Logbook root or lies inside it, which the rule forbids",
      },
    },
    errors: READ_ERRORS,
    parse: bare("volumes"),
  },
  {
    name: "list",
    usage: "[--repo <id>] [--status <status>] [--volume <name>]",
    summary: "Lists changes across volumes.",
    arguments: positionalSchema([]),
    options: optionsSchema({
      repo: text("only changes of this target repository"),
      status: { type: "string", description: "only changes whose specification has this status", enum: ALL_STATUSES },
      volume: text("only changes in this volume"),
    }),
    output: { type: "array", fields: RECORD_FIELDS },
    errors: ["usage", "volume-not-found", "external"],
    parse: (args) => ({ name: "list", ...parseListOptions(args) }),
  },
  {
    name: "show",
    usage: "<change-id> [--document <spec|plan|tasks>]",
    summary: "Shows a change, or one document's frontmatter and body.",
    arguments: positionalSchema([CHANGE_ID_SCHEMA]),
    options: optionsSchema({
      document: { ...DOCUMENT_SCHEMA, description: "show this document instead of the change" },
    }),
    output: {
      type: "object",
      fields: {
        ...RECORD_FIELDS,
        remote_location: "the volume's remote, a commit it has, and the document paths, or null",
        document: "with --document: the document kind",
        frontmatter: "with --document: the frontmatter fields",
        body: "with --document: the body text",
      },
    },
    errors: ["usage", "change-not-found", "not-found", "refused", "external"],
    parse: parseShowOptions,
  },
  {
    name: "next",
    usage: "<key> [--repo <id> --slug <slug>] [--volume <name>]",
    summary: "Finds the next change ID of a recorded key, and with a repository and slug its folder.",
    arguments: positionalSchema([
      { type: "string", title: "key", description: "a repository key", pattern: KEY.source },
    ]),
    options: optionsSchema({
      repo: text("the target repository, together with --slug"),
      slug: text("the change slug, together with --repo"),
      volume: text("the volume for a new target repository"),
    }),
    output: {
      type: "object",
      fields: {
        key: "the repository key",
        next: "the next change ID: the highest number used with the key plus 1",
        volume: "the chosen volume",
        path: "the change folder, relative to the volume",
      },
    },
    errors: ["usage", "volume-not-found", "not-found", "refused", "external"],
    parse: (args) => ({ name: "next", ...parseNextOptions(args) }),
  },
  {
    name: "check",
    usage: "",
    summary:
      "Validates all registered volumes, including references from open changes to changes in other volumes; with errors it prints its report and exits with 3.",
    arguments: positionalSchema([]),
    options: optionsSchema(),
    output: {
      type: "object",
      fields: { ok: "whether the Logbook is valid", errors: "the errors", warnings: "the warnings" },
    },
    errors: READ_ERRORS,
    parse: bare("check"),
  },
  {
    name: "new",
    usage: "<key> --repo <id> --slug <slug> --title <title> [--ticket <ID>] [--volume <name>]",
    summary:
      "Creates a change with draft specification and plan; refuses a title that names a change in another volume.",
    arguments: positionalSchema([
      { type: "string", title: "key", description: "a repository key", pattern: KEY.source },
    ]),
    options: optionsSchema(
      {
        repo: text("the target repository ID"),
        slug: text("the change slug"),
        title: text("the change title"),
        ticket: { type: "string", description: "a ticket ID", pattern: TICKET.source },
        volume: text("the volume for a new target repository"),
      },
      ["repo", "slug", "title"],
    ),
    output: { type: "object", fields: WRITE_FIELDS },
    errors: ["usage", "volume-not-found", "not-found", "refused", "invalid-document", "push-rejected", "external"],
    parse: (args) => ({ name: "new", ...parseNewOptions(args) }),
  },
  {
    name: "write",
    usage: "<change-id> <spec|plan|tasks> [--fix <what>]  (body on standard input)",
    summary:
      "Replaces a document's body with standard input; refuses a body of an open change that names a change in another volume.",
    arguments: positionalSchema([CHANGE_ID_SCHEMA, DOCUMENT_SCHEMA]),
    options: optionsSchema({ fix: text("a small fix that keeps every approval") }),
    output: { type: "object", fields: WRITE_FIELDS },
    errors: [...CHANGE_WRITE_ERRORS, "approval-order"],
    parse: (args) => {
      const parsed = parseChangeCommand(
        "write",
        args,
        "<change-id> <spec|plan|tasks>",
        ["fix"],
        (count) => count === 1,
      );
      return {
        name: "write",
        changeId: parsed.changeId,
        document: parseDocument(parsed.values[0]),
        fix: parsed.options.fix,
      };
    },
  },
  {
    name: "approve",
    usage: "<change-id> <spec plan|tasks>",
    summary: "Records the change owner's approval of the specification and plan, or of the task list.",
    arguments: positionalSchema([CHANGE_ID_SCHEMA, DOCUMENT_SCHEMA], [DOCUMENT_SCHEMA]),
    options: optionsSchema(),
    output: { type: "object", fields: WRITE_FIELDS },
    errors: [...CHANGE_WRITE_ERRORS, "approval-order"],
    parse: (args) => {
      const parsed = parseChangeCommand("approve", args, "<change-id> <spec plan|tasks>", [], (count) => count > 0);
      return { name: "approve", changeId: parsed.changeId, documents: parsed.values };
    },
  },
  {
    name: "done",
    usage: "<change-id>",
    summary: "Sets an approved change to done.",
    arguments: positionalSchema([CHANGE_ID_SCHEMA]),
    options: optionsSchema(),
    output: { type: "object", fields: WRITE_FIELDS },
    errors: [...CHANGE_WRITE_ERRORS, "approval-order"],
    parse: changeOnly("done"),
  },
  {
    name: "abandon",
    usage: "<change-id> --reason <reason>",
    summary: "Abandons an open change with a reason and clears its queue and claim.",
    arguments: positionalSchema([CHANGE_ID_SCHEMA]),
    options: optionsSchema({ reason: text("one line") }, ["reason"]),
    output: { type: "object", fields: WRITE_FIELDS },
    errors: CHANGE_WRITE_ERRORS,
    parse: (args) => {
      const parsed = parseChangeCommand("abandon", args, "<change-id>", ["reason"], (count) => count === 0);
      return { name: "abandon", changeId: parsed.changeId, reason: parsed.options.reason };
    },
  },
  {
    name: "record",
    usage:
      "<change-id> [--remote <url>] [--branch <name>] [--merge-request <url>] [--merge-request-status <status>] [--harness-type <name>] [--harness-model <id>] [--review-request <yes|no>] [--ticket <ID|none>]",
    summary: "Records implementation fields or the ticket and keeps every approval.",
    arguments: positionalSchema([CHANGE_ID_SCHEMA]),
    options: {
      ...optionsSchema({
        remote: text("the target repository's remote"),
        branch: text("the implementation branch"),
        "merge-request": text("the merge request URL"),
        "merge-request-status": {
          type: "string",
          description: "the merge request status",
          enum: [...MERGE_REQUEST_STATUSES],
        },
        "harness-type": {
          type: "string",
          description: "the implementation agent's harness type",
          pattern: HARNESS_TYPE.source,
        },
        "harness-model": {
          type: "string",
          description: "the harness model; none restores the harness default",
          pattern: HARNESS_MODEL.source,
        },
        "review-request": { type: "string", description: "whether to request an advisory review", enum: ["yes", "no"] },
        ticket: {
          type: "string",
          description: "a ticket ID; none removes the ticket; refused on a claimed change",
          anyOf: [{ pattern: TICKET.source }, { const: "none" }],
        },
      }),
      minProperties: 1,
    },
    output: { type: "object", fields: WRITE_FIELDS },
    errors: CHANGE_WRITE_ERRORS,
    parse: (args) => {
      const parsed = parseChangeCommand(
        "record",
        args,
        "<change-id>",
        [...IMPLEMENTATION_FIELDS, "ticket"],
        (count) => count === 0,
      );
      return { name: "record", changeId: parsed.changeId, values: parsed.options };
    },
  },
  {
    name: "prerequisites",
    usage: "<change-id> [<change-id>...]",
    summary: "Replaces a change's prerequisites, or removes them without IDs; refuses a change in another volume.",
    arguments: positionalSchema([CHANGE_ID_SCHEMA], [], CHANGE_ID_SCHEMA),
    options: optionsSchema(),
    output: { type: "object", fields: WRITE_FIELDS },
    errors: CHANGE_WRITE_ERRORS,
    parse: (args) => {
      const parsed = parseChangeCommand("prerequisites", args, "<change-id> [<change-id>...]", [], () => true);
      return { name: "prerequisites", changeId: parsed.changeId, prerequisites: parsed.values };
    },
  },
  {
    name: "queue",
    usage: "<change-id> [--machine <name>]",
    summary: "Queues an approved change for the watcher, optionally for a target machine.",
    arguments: positionalSchema([CHANGE_ID_SCHEMA]),
    options: optionsSchema({
      machine: { type: "string", description: "the target machine for this queued change", pattern: MACHINE.source },
    }),
    output: { type: "object", fields: WRITE_FIELDS },
    errors: [...CHANGE_WRITE_ERRORS, "approval-order"],
    parse: (args) => {
      const parsed = parseChangeCommand("queue", args, "<change-id>", ["machine"], (count) => count === 0);
      const machine = parsed.options.machine;
      if (machine !== undefined && !MACHINE.test(machine)) {
        throw new CommandError(
          "queue --machine must use lowercase letters, digits, dots, and hyphens, start with a letter or digit, and have at most 63 characters",
          "usage",
        );
      }
      return { name: "queue", changeId: parsed.changeId, ...(machine === undefined ? {} : { machine }) };
    },
  },
  {
    name: "unqueue",
    usage: "<change-id>",
    summary: "Removes the queue flag of a change that is not claimed.",
    arguments: positionalSchema([CHANGE_ID_SCHEMA]),
    options: optionsSchema(),
    output: { type: "object", fields: WRITE_FIELDS },
    errors: CHANGE_WRITE_ERRORS,
    parse: changeOnly("unqueue"),
  },
  {
    name: "claim",
    usage: "<change-id> --machine <name> [--remote <url>] [--branch <name>]",
    summary: "Claims an approved change for a machine; the claim counts only once the remote has it.",
    arguments: positionalSchema([CHANGE_ID_SCHEMA]),
    options: {
      ...optionsSchema(
        {
          machine: { type: "string", description: "the machine that claims the change", pattern: MACHINE.source },
          remote: text("the target repository's remote, together with --branch"),
          branch: text("the implementation branch"),
        },
        ["machine"],
      ),
      dependentRequired: { remote: ["branch"] },
    },
    output: { type: "object", fields: WRITE_FIELDS },
    errors: [...CHANGE_WRITE_ERRORS, "approval-order", "claim-held", "claim-raced", "remote-unreachable"],
    parse: (args) => {
      const parsed = parseChangeCommand(
        "claim",
        args,
        "<change-id>",
        ["machine", "remote", "branch"],
        (count) => count === 0,
      );
      const { machine, remote, branch } = parsed.options;
      if (machine === undefined) throw new CommandError("claim needs --machine", "usage");
      if (remote !== undefined && branch === undefined)
        throw new CommandError("claim needs --branch with --remote", "usage");
      return {
        name: "claim",
        changeId: parsed.changeId,
        machine,
        ...(remote === undefined ? {} : { remote }),
        ...(branch === undefined ? {} : { branch }),
      };
    },
  },
  {
    name: "release",
    usage: "<change-id>",
    summary: "Removes a change's claim and keeps every approval.",
    arguments: positionalSchema([CHANGE_ID_SCHEMA]),
    options: optionsSchema(),
    output: { type: "object", fields: WRITE_FIELDS },
    errors: CHANGE_WRITE_ERRORS,
    parse: changeOnly("release"),
  },
  {
    name: "key add",
    usage: "<key> --repo <id> [--volume <name>] [--reuse]",
    summary:
      "Records the key of a repository without a key record, from its change folders' lowest number or from 1; a former key, taken with --reuse, starts after its highest number.",
    arguments: positionalSchema([
      { type: "string", title: "key", description: "a repository key", pattern: KEY.source },
    ]),
    options: optionsSchema(
      {
        repo: text("the target repository ID"),
        volume: text("the volume for a new target repository"),
        reuse: { type: "boolean", description: "take a former key of another repository; a flag without a value" },
      },
      ["repo"],
    ),
    output: {
      type: "object",
      fields: {
        ...KEY_RECORD_FIELDS,
        commit: "the new commit, or null when nothing changed",
        sync: "what the sync pulled, pushed, or warned about, when anything",
      },
    },
    errors: ["usage", "volume-not-found", "not-found", "refused", "invalid-document", "push-rejected", "external"],
    parse: (args) => ({ name: "key add", ...parseKeyAddOptions(args) }),
  },
  {
    name: "key change",
    usage: "<key> --repo <id> [--reuse]",
    summary:
      "Changes a repository's current key; its changes keep their numbers and folders, and their former IDs still resolve.",
    arguments: positionalSchema([
      { type: "string", title: "key", description: "the new repository key", pattern: KEY.source },
    ]),
    options: optionsSchema(
      {
        repo: text("the target repository ID"),
        reuse: { type: "boolean", description: "take a former key of another repository; a flag without a value" },
      },
      ["repo"],
    ),
    output: {
      type: "object",
      fields: {
        ...KEY_RECORD_FIELDS,
        commit: "the new commit of the key record, or null when nothing changed",
        rewritten: "the current IDs of the changes whose prerequisites were rewritten to current IDs",
        warnings: "the volumes whose prerequisites could not be rewritten, and why; their old IDs still resolve",
        sync: "what the sync pulled, pushed, or warned about, when anything",
      },
    },
    errors: ["usage", "volume-not-found", "not-found", "refused", "invalid-document", "push-rejected", "external"],
    parse: (args) => ({ name: "key change", ...parseKeyChangeOptions(args) }),
  },
  {
    name: "key list",
    usage: "[--repo <id>] [--volume <name>]",
    summary: "Lists the key records across volumes: each repository's current key and key ranges.",
    arguments: positionalSchema([]),
    options: optionsSchema({
      repo: text("only the key record of this target repository"),
      volume: text("only key records in this volume"),
    }),
    output: { type: "array", fields: KEY_RECORD_FIELDS },
    errors: ["usage", "volume-not-found", "external"],
    parse: (args) => ({ name: "key list", ...parseKeyListOptions(args) }),
  },
  {
    name: "sync",
    usage: "",
    summary: "Pulls and pushes every volume with a remote; failures are warnings.",
    arguments: positionalSchema([]),
    options: optionsSchema(),
    output: {
      type: "object",
      fields: { volumes: "each volume's outcome", warnings: "the volumes that failed and why" },
    },
    errors: READ_ERRORS,
    parse: bare("sync"),
  },
  {
    name: "describe",
    usage: "",
    summary: "Describes the module, its error codes, and its commands; use --json.",
    arguments: positionalSchema([]),
    options: optionsSchema(),
    output: {
      type: "object",
      fields: {
        module: "the module name",
        version: "the module version",
        errors: "every error code with its category, exit code, and meaning",
        commands: "every command with its summary, arguments, options, output fields, and error codes",
      },
    },
    errors: ["usage"],
    parse: bare("describe"),
  },
];

export function helpText(): string {
  const lines = COMMANDS.map(({ name, usage }) => `  ${usage === "" ? name : `${name} ${usage}`}`);
  return ["Usage: logbook [--json] <command>", "       logbook --version [--json]", "Commands:", ...lines].join("\n");
}

/** Parses a command and its arguments, without `--json`. Throws on invalid input. */
export function parseCommand(args: string[]): Command {
  const [command, ...commandArgs] = args;
  if (command === "key") {
    const [subcommand, ...subcommandArgs] = commandArgs;
    const spec = COMMANDS.find(({ name }) => name === `key ${subcommand}`);
    if (subcommand === undefined || spec === undefined) {
      const known = COMMANDS.filter(({ name }) => name.startsWith("key ")).map(({ name }) => name.slice(4));
      throw new CommandError(`key requires a subcommand: ${known.join(", ")}`, "usage");
    }
    return spec.parse(subcommandArgs);
  }
  const spec = COMMANDS.find(({ name }) => name === command && !name.includes(" "));
  if (spec === undefined) throw new CommandError(`unknown command: ${command}`, "usage");
  return spec.parse(commandArgs);
}

export function formatRecord(record: ChangeRecord, includePaths = false): string {
  const label =
    record.former_ids.length === 0
      ? record.path
      : `${record.path} id=${record.id} former-ids=${record.former_ids.join(",")}`;
  const documents = DOCUMENTS.map((name) => {
    const document = record.documents[name];
    return includePaths ? `${name}=${document.status}:${document.path}` : `${name}=${document.status}`;
  });
  const implementation = includePaths
    ? [
        record.harness_type !== null && (record.harness_model !== null || record.review_request)
          ? `harness-type=${record.harness_type}`
          : null,
        record.harness_model === null ? null : `harness-model=${record.harness_model}`,
        record.review_request ? "review-request=yes" : null,
      ].filter((field): field is string => field !== null)
    : [];
  return `${record.volume}:${label} ${documents.join(" ")}${implementation.length === 0 ? "" : ` ${implementation.join(" ")}`}`;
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
  const { changeId, volume, documents, statuses, commit, sync, warnings } = result;
  if (json) {
    writeJson(output, { id: changeId, volume, documents, statuses, commit, ...syncJson(sync), warnings });
    return result.exitCode;
  }
  renderSyncWarnings(output, [...(sync?.warnings ?? []), ...warnings]);
  const words = [
    changeId,
    `volume=${volume}`,
    ...Object.entries(statuses).map(([kind, status]) => `${kind}=${status}`),
  ];
  words.push(commit === null ? "no change" : `commit ${commit.slice(0, 7)}`);
  if (sync?.pulled) words.push("pulled");
  if (sync?.pushed) words.push("pushed");
  output.stdout(`${words.join(" ")}\n`);
  return result.exitCode;
}

/** A key range as JSON: an open range has `last: null`. */
function rangeJson(range: KeyRange): { key: string; first: number; last: number | null } {
  return { key: range.key, first: range.first, last: range.last ?? null };
}

/** A key range as text: `ABC:1-` when open, `ABC:1-4` when closed. */
function rangeText(range: KeyRange): string {
  return `${range.key}:${range.first}-${range.last ?? ""}`;
}

export function renderKeyAdd(output: Output, json: boolean, result: KeyAddResult): number {
  const { repository, volume, record, commit, sync } = result;
  if (json) {
    writeJson(output, {
      repository,
      volume,
      key: record.key,
      ranges: record.ranges.map(rangeJson),
      commit,
      ...syncJson(sync),
    });
    return result.exitCode;
  }
  renderSyncWarnings(output, sync?.warnings ?? []);
  const words = [
    repository,
    `volume=${volume}`,
    `key=${record.key}`,
    `ranges=${record.ranges.map(rangeText).join(",")}`,
  ];
  words.push(commit === null ? "no change" : `commit ${commit.slice(0, 7)}`);
  if (sync?.pulled) words.push("pulled");
  if (sync?.pushed) words.push("pushed");
  output.stdout(`${words.join(" ")}\n`);
  return result.exitCode;
}

export function renderKeyChange(output: Output, json: boolean, result: KeyChangeResult): number {
  const { repository, volume, record, commit, sync, rewritten, warnings } = result;
  if (json) {
    writeJson(output, {
      repository,
      volume,
      key: record.key,
      ranges: record.ranges.map(rangeJson),
      commit,
      rewritten,
      warnings,
      ...syncJson(sync),
    });
    return result.exitCode;
  }
  renderSyncWarnings(output, [...(sync?.warnings ?? []), ...warnings]);
  const words = [
    repository,
    `volume=${volume}`,
    `key=${record.key}`,
    `ranges=${record.ranges.map(rangeText).join(",")}`,
  ];
  words.push(commit === null ? "no change" : `commit ${commit.slice(0, 7)}`);
  if (rewritten.length > 0) words.push(`rewritten=${rewritten.join(",")}`);
  if (sync?.pulled) words.push("pulled");
  if (sync?.pushed) words.push("pushed");
  output.stdout(`${words.join(" ")}\n`);
  return result.exitCode;
}

export function renderKeyList(output: Output, json: boolean, result: KeyListResult): number {
  if (json) {
    writeJson(
      output,
      result.records.map(({ repository, volume, key, ranges }) => ({
        repository,
        volume,
        key,
        ranges: ranges.map(rangeJson),
      })),
    );
  } else if (result.records.length === 0) output.stdout("No key records.\n");
  else
    for (const { repository, volume, key, ranges } of result.records) {
      output.stdout(`${volume}:${repository} key=${key} ranges=${ranges.map(rangeText).join(",")}\n`);
    }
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

export function renderCloneVolume(output: Output, json: boolean, result: CloneVolumeResult): number {
  if (json) writeJson(output, { name: result.name });
  else output.stdout(`Cloned volume ${result.name}\n`);
  return result.exitCode;
}

export function renderVolumes(output: Output, json: boolean, result: ListVolumesResult): number {
  if (json) writeJson(output, result.volumes);
  else if (result.volumes.length === 0) output.stdout("No volumes registered.\n");
  else
    for (const volume of result.volumes) {
      output.stdout(
        `${volume.name} repositories=${volume.repositories} changes=${volume.changes} git=${volume.is_git_repository ? "yes" : "no"} upstream=${volume.has_upstream ? "yes" : "no"}\n`,
      );
    }
  if (!json)
    for (const volume of result.volumes.filter((entry) => entry.inside_logbook_root)) {
      output.stdout(`WARNING: volume ${volume.name} lies inside the Logbook root; a volume must lie outside it\n`);
    }
  return result.exitCode;
}

/** The module's name and version, which the composition root reads from `package.json`. */
export type ModuleInfo = { module: string; version: string };

export type Description = ModuleInfo & {
  requires: Record<string, string>;
  errors: Array<{ code: ErrorCode; category: string; exit_code: number; meaning: string }>;
  commands: Array<Omit<CommandSpec, "parse">>;
};

/** What `describe --json` prints: the module, its error codes, and its commands from the command table. */
export function describeModule(info: ModuleInfo): Description {
  return {
    module: info.module,
    version: info.version,
    requires: {},
    errors: (Object.keys(ERROR_CODES) as ErrorCode[]).map((code) => ({
      code,
      category: ERROR_CODES[code].category,
      exit_code: exitCodeOf(code),
      meaning: ERROR_CODES[code].meaning,
    })),
    commands: COMMANDS.map(({ name, usage, summary, arguments: positional, options, output, errors }) => ({
      name,
      usage,
      summary,
      arguments: positional,
      options,
      output,
      errors,
    })),
  };
}

export function renderDescribe(output: Output, json: boolean, info: ModuleInfo): number {
  const description = describeModule(info);
  if (json) {
    writeJson(output, description);
    return 0;
  }
  const lines = [`${description.module} ${description.version}`, "Commands:"];
  for (const command of description.commands) {
    lines.push(
      `  ${command.usage === "" ? command.name : `${command.name} ${command.usage}`}`,
      `      ${command.summary}`,
    );
  }
  lines.push("Error codes:");
  for (const error of description.errors) lines.push(`  ${error.code} (exit ${error.exit_code}): ${error.meaning}`);
  lines.push("Exit codes by category:");
  for (const [category, { exitCode, meaning }] of Object.entries(ERROR_CATEGORIES))
    lines.push(`  ${exitCode} ${category}: ${meaning}`);
  output.stdout(`${lines.join("\n")}\n`);
  return 0;
}

/** Prints `logbook <version>`, or the module and version as JSON. */
export function renderVersion(output: Output, json: boolean, info: ModuleInfo): number {
  if (json) writeJson(output, { module: info.module, version: info.version });
  else output.stdout(`${info.module} ${info.version}\n`);
  return 0;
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
  const typed =
    error instanceof LogbookError
      ? error
      : new LogbookError("external", error instanceof Error ? error.message : String(error));
  if (json) writeJson(output, { error: { code: typed.code, message: typed.message, details: typed.details } });
  else output.stderr(`ERROR: ${typed.message}\n`);
  return exitCodeOf(typed.code);
}
