#!/usr/bin/env node

import { realpathSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CHANGES_DIR,
  CommandError,
  DOCUMENTS,
  STATUSES,
  TOOL_DIRS,
  type ChangeRecord,
  type DocumentKind,
} from "../src/domain/change.ts";
import {
  changePath,
  findChange,
  listChanges,
  nextChangeId,
  requireChangeId,
  requireKey,
  requireRepositoryId,
  requireSlug,
} from "../src/domain/records.ts";
import type { ChangeFolder, DocumentRead, RepositoryFolder, RootFolder, Snapshot } from "../src/domain/snapshot.ts";
import { checkLogbook, type CheckResult } from "../src/domain/validation.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export type { ChangeRecord };

export class Logbook {
  readonly root: string;
  readonly changesRoot: string;

  constructor(root: string) {
    this.root = resolve(root);
    this.changesRoot = resolve(this.root, CHANGES_DIR);
  }

  async isDirectory(path: string): Promise<boolean> {
    try {
      return (await stat(path)).isDirectory();
    } catch {
      return false;
    }
  }

  async exists(path: string): Promise<boolean> {
    try {
      await stat(path);
      return true;
    } catch {
      return false;
    }
  }

  async isFile(path: string): Promise<boolean> {
    try {
      return (await stat(path)).isFile();
    } catch {
      return false;
    }
  }

  async subfolders(path: string): Promise<string[]> {
    try {
      const entries = await readdir(path, { withFileTypes: true });
      return entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
    } catch {
      return [];
    }
  }

  async readDocument(path: string): Promise<DocumentRead> {
    if (!(await this.isFile(path))) return { type: "missing" };
    try {
      const bytes = await readFile(path);
      return { type: "text", text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
    } catch (error) {
      return { type: "unreadable", error: String(error) };
    }
  }

  async changeFolder(repository: string, name: string): Promise<ChangeFolder> {
    const path = resolve(repository, name);
    let entries: ChangeFolder["entries"];
    try {
      const items = await readdir(path, { withFileTypes: true });
      entries = items
        .sort((left, right) => left.name.localeCompare(right.name))
        .map((entry) => ({ name: entry.name, isFile: entry.isFile() }));
    } catch (error) {
      entries = { error: String(error) };
    }
    const documents = {} as Record<DocumentKind, DocumentRead>;
    for (const kind of DOCUMENTS) documents[kind] = await this.readDocument(resolve(path, `${kind}.md`));
    return { name, entries, documents };
  }

  async rootFolders(): Promise<Snapshot["rootFolders"]> {
    let names: string[];
    try {
      const entries = await readdir(this.root, { withFileTypes: true });
      names = entries
        .filter(
          (entry) =>
            entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== CHANGES_DIR && !TOOL_DIRS.has(entry.name),
        )
        .map((entry) => entry.name)
        .sort();
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
    const folders: RootFolder[] = [];
    for (const name of names) folders.push({ name, subfolders: await this.subfolders(resolve(this.root, name)) });
    return folders;
  }

  async repositories(): Promise<RepositoryFolder[]> {
    let names: string[];
    try {
      const entries = await readdir(this.changesRoot, { withFileTypes: true });
      names = entries
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "__pycache__")
        .map((entry) => entry.name)
        .sort();
    } catch {
      return [];
    }
    const repositories: RepositoryFolder[] = [];
    for (const name of names) {
      const path = resolve(this.changesRoot, name);
      const changes: ChangeFolder[] = [];
      for (const change of await this.subfolders(path)) changes.push(await this.changeFolder(path, change));
      repositories.push({ name, changes });
    }
    return repositories;
  }

  async load(): Promise<Snapshot> {
    const snapshot: Snapshot = {
      root: this.root,
      rootExists: await this.isDirectory(this.root),
      changesExists: false,
      changesIsGitRepository: false,
      rootFolders: [],
      repositories: [],
    };
    if (!snapshot.rootExists) return snapshot;
    snapshot.changesExists = await this.isDirectory(this.changesRoot);
    snapshot.changesIsGitRepository = snapshot.changesExists && (await this.exists(resolve(this.changesRoot, ".git")));
    snapshot.rootFolders = await this.rootFolders();
    if (snapshot.changesExists) snapshot.repositories = await this.repositories();
    return snapshot;
  }

  async listChanges(repository?: string, status?: string): Promise<ChangeRecord[]> {
    return listChanges(await this.load(), { repository, status });
  }

  async show(changeId: string): Promise<ChangeRecord> {
    requireChangeId(changeId);
    return findChange(await this.load(), changeId);
  }

  async nextChangeId(key: string): Promise<string> {
    requireKey(key);
    return nextChangeId(await this.load(), key);
  }

  async check(): Promise<CheckResult> {
    return checkLogbook(await this.load());
  }
}

function formatRecord(record: ChangeRecord, includePaths = false): string {
  const label = `${record.repository}/${record.id}-${record.slug}`;
  const documents = DOCUMENTS.map((name) => {
    const document = record.documents[name];
    return includePaths
      ? `${name}=${document.status}:${document.path}`
      : `${name}=${document.status}`;
  });
  return `${label} ${documents.join(" ")}`;
}

function helpText(): string {
  return [
    "Usage: logbook [--json] <command>",
    "Commands:",
    "  list [--repo <id>] [--status <status>]",
    "  show <change-id>",
    "  next <key> [--repo <id> --slug <slug>]",
    "  check",
  ].join("\n");
}

function parseListOptions(args: string[]): { repository?: string; status?: string } {
  const options: { repository?: string; status?: string } = {};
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

function parseNextOptions(args: string[]): { key: string; repository?: string; slug?: string } {
  const [key, ...rest] = args;
  if (!key || key.startsWith("--")) throw new Error("next requires a key");
  const options: { key: string; repository?: string; slug?: string } = { key };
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

function writeJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

async function main(argv = process.argv.slice(2)): Promise<number> {
  const json = argv.includes("--json");
  const args = argv.filter((argument) => argument !== "--json");
  if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
    process.stdout.write(`${helpText()}\n`);
    return 0;
  }

  const [command, ...commandArgs] = args;
  const logbook = new Logbook(ROOT);
  try {
    if (command === "list") {
      const options = parseListOptions(commandArgs);
      const records = await logbook.listChanges(options.repository, options.status);
      if (json) writeJson(records);
      else if (records.length === 0) process.stdout.write("No changes.\n");
      else for (const record of records) process.stdout.write(`${formatRecord(record)}\n`);
      return 0;
    }
    if (command === "show") {
      if (commandArgs.length !== 1) throw new Error("show requires <change-id>");
      const record = await logbook.show(commandArgs[0]);
      if (json) writeJson(record);
      else process.stdout.write(`${formatRecord(record, true)}\n`);
      return 0;
    }
    if (command === "next") {
      const options = parseNextOptions(commandArgs);
      if (options.repository === undefined || options.slug === undefined) {
        const next = await logbook.nextChangeId(options.key);
        if (json) writeJson({ key: options.key, next });
        else process.stdout.write(`${next}\n`);
        return 0;
      }
      requireRepositoryId(options.repository);
      requireSlug(options.slug);
      const next = await logbook.nextChangeId(options.key);
      const path = changePath(options.repository, next, options.slug);
      if (json) writeJson({ key: options.key, next, path });
      else process.stdout.write(`${next} ${path}\n`);
      return 0;
    }
    if (command === "check") {
      if (commandArgs.length > 0) throw new Error("check takes no arguments");
      const { errors, warnings } = await logbook.check();
      if (json) writeJson({ ok: errors.length === 0, errors, warnings });
      else {
        for (const warning of warnings) process.stdout.write(`WARNING: ${warning}\n`);
        if (errors.length === 0) process.stdout.write("OK: Logbook is valid\n");
        else for (const error of errors) process.stdout.write(`ERROR: ${error}\n`);
      }
      return errors.length === 0 ? 0 : 1;
    }
    throw new Error(`unknown command: ${command}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json) writeJson({ error: message });
    else process.stderr.write(`ERROR: ${message}\n`);
    return error instanceof CommandError ? 1 : 2;
  }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === fileURLToPath(import.meta.url)) {
  void main().then((code) => {
    process.exitCode = code;
  });
}
