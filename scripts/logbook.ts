#!/usr/bin/env node

import { realpathSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const KEBAB_CASE = "[a-z0-9]+(?:-[a-z0-9]+)*";
const KEY_PATTERN = "[A-Z][A-Z0-9]{1,4}";
const KEY = new RegExp(`^${KEY_PATTERN}$`);
const CHANGE_NAME = new RegExp(`^(?<key>${KEY_PATTERN})-(?<number>[0-9]{4})-(?<slug>${KEBAB_CASE})$`);
const CHANGE_ID = new RegExp(`^(?<key>${KEY_PATTERN})-(?<number>[0-9]{4})$`);
const REPOSITORY_ID = new RegExp(`^${KEBAB_CASE}$`);
const SLUG = new RegExp(`^${KEBAB_CASE}$`);
const NUMBER_PREFIX = new RegExp(`^(${KEY_PATTERN})-([0-9]{4})-`);
const KEY_NAME = /^[a-z][a-z0-9_-]*$/;
const DOCUMENTS = ["spec", "plan", "tasks"] as const;
const ALLOWED_FILES = new Set(["spec.md", "plan.md", "tasks.md"]);
const STATUSES = {
  spec: new Set(["draft", "approved", "done", "abandoned"]),
  plan: new Set(["draft", "approved"]),
  tasks: new Set(["draft", "approved"]),
} as const;
const IMPLEMENTATION_FIELDS = ["remote", "branch", "merge-request", "merge-request-status"] as const;
const FIELDS = {
  spec: new Set<string>(["status", "approved", "reason", "ticket", ...IMPLEMENTATION_FIELDS]),
  plan: new Set<string>(["status", "approved"]),
  tasks: new Set<string>(["status", "approved"]),
} as const;
const MERGE_REQUEST_STATUSES = new Set(["draft", "open", "merged", "closed"]);
const HTTPS_URL = /^https:\/\/[^\s/?#@]+(?:[/?#]\S*)?$/;
const SSH_URL = /^ssh:\/\/(?:[^\s/?#@:]+@)?[^\s/?#@]+(?:[/?#]\S*)?$/;
const SCP_REMOTE = /^[^\s/@:]+@[^\s/@:]+:\S+$/;
const CHANGES_DIR = "changes";
const TOOL_DIRS = new Set(["brand", "docs", "templates", "scripts", "tests", "node_modules", "dist", "coverage"]);

type DocumentKind = (typeof DOCUMENTS)[number];
type Frontmatter = Record<string, string>;
type DocumentStatus = { status: string; path: string };
export type ChangeRecord = {
  id: string;
  key: string;
  ticket: string | null;
  remote: string | null;
  branch: string | null;
  merge_request: string | null;
  merge_request_status: string | null;
  repository: string;
  number: string;
  slug: string;
  path: string;
  documents: Record<DocumentKind, DocumentStatus>;
};
type FrontmatterResult = { values: Frontmatter | null; errors: string[] };
type CheckResult = { errors: string[]; warnings: string[] };

class CommandError extends Error {}

export class Logbook {
  readonly root: string;
  readonly changesRoot: string;

  constructor(root: string) {
    this.root = resolve(root);
    this.changesRoot = resolve(this.root, CHANGES_DIR);
  }

  relativePath(path: string): string {
    const result = relative(this.root, path);
    return result.split(sep).join("/");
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

  async repositoryDirectories(): Promise<string[]> {
    if (!(await this.isDirectory(this.changesRoot))) return [];
    try {
      const entries = await readdir(this.changesRoot, { withFileTypes: true });
      return entries
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "__pycache__")
        .map((entry) => resolve(this.changesRoot, entry.name))
        .sort();
    } catch {
      return [];
    }
  }

  requireRepositoryId(repositoryName: string): void {
    if (!REPOSITORY_ID.test(repositoryName)) {
      throw new CommandError(`invalid repository ID: ${repositoryName} (expected lowercase kebab-case)`);
    }
  }

  requireSlug(slug: string): void {
    if (!SLUG.test(slug)) throw new CommandError(`invalid slug: ${slug} (expected lowercase kebab-case)`);
  }

  changePath(repositoryName: string, changeId: string, slug: string): string {
    return this.relativePath(resolve(this.changesRoot, repositoryName, `${changeId}-${slug}`));
  }

  async changeDirectories(repository: string): Promise<string[]> {
    try {
      const entries = await readdir(repository, { withFileTypes: true });
      return entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => resolve(repository, entry.name))
        .sort();
    } catch {
      return [];
    }
  }

  async readFrontmatter(path: string): Promise<FrontmatterResult> {
    let lines: string[];
    try {
      const bytes = await readFile(path);
      lines = new TextDecoder("utf-8", { fatal: true }).decode(bytes).split(/\r?\n/);
    } catch (error) {
      return {
        values: null,
        errors: [`cannot read ${this.relativePath(path)}: ${String(error)}`],
      };
    }

    if (lines[0] !== "---") {
      return {
        values: null,
        errors: [`${this.relativePath(path)}: missing frontmatter opening '---'`],
      };
    }

    const end = lines.indexOf("---", 1);
    if (end === -1) {
      return {
        values: null,
        errors: [`${this.relativePath(path)}: missing frontmatter closing '---'`],
      };
    }

    const values: Frontmatter = Object.create(null) as Frontmatter;
    const errors: string[] = [];
    for (let index = 1; index < end; index += 1) {
      const line = lines[index];
      if (!line.trim()) continue;
      const colon = line.indexOf(":");
      if (colon === -1) {
        errors.push(`${this.relativePath(path)}:${index + 1}: expected a key: value line`);
        continue;
      }
      const key = line.slice(0, colon);
      const value = line.slice(colon + 1).trim();
      if (!KEY_NAME.test(key) || !value) {
        errors.push(`${this.relativePath(path)}:${index + 1}: invalid frontmatter field`);
        continue;
      }
      if (Object.hasOwn(values, key)) {
        errors.push(`${this.relativePath(path)}:${index + 1}: duplicate field '${key}'`);
        continue;
      }
      values[key] = value;
    }
    return { values, errors };
  }

  async documentStatus(path: string): Promise<string> {
    if (!(await this.isFile(path))) return "missing";
    const { values } = await this.readFrontmatter(path);
    if (values === null) return "invalid";
    return values.status ?? "invalid";
  }

  async changeRecord(repository: string, change: string): Promise<ChangeRecord> {
    const changeName = change.split(sep).at(-1) ?? change;
    const match = CHANGE_NAME.exec(changeName);
    if (!match?.groups?.key || !match.groups.number || !match.groups.slug) {
      throw new Error(`invalid change folder name: ${this.relativePath(change)}`);
    }
    const documents = {} as Record<DocumentKind, DocumentStatus>;
    for (const document of DOCUMENTS) {
      const path = resolve(change, `${document}.md`);
      documents[document] = {
        status: await this.documentStatus(path),
        path: this.relativePath(path),
      };
    }
    const spec = await this.readFrontmatter(resolve(change, "spec.md"));
    const key = match.groups.key;
    const number = match.groups.number;
    return {
      id: `${key}-${number}`,
      key,
      ticket: spec.values?.ticket ?? null,
      remote: spec.values?.remote ?? null,
      branch: spec.values?.branch ?? null,
      merge_request: spec.values?.["merge-request"] ?? null,
      merge_request_status: spec.values?.["merge-request-status"] ?? null,
      repository: repository.split(sep).at(-1) ?? repository,
      number,
      slug: match.groups.slug,
      path: this.relativePath(change),
      documents,
    };
  }

  async listChanges(repositoryFilter?: string, statusFilter?: string): Promise<ChangeRecord[]> {
    const results: ChangeRecord[] = [];
    for (const repositoryPath of await this.repositoryDirectories()) {
      const repository = repositoryPath.split(sep).at(-1) ?? repositoryPath;
      if (repositoryFilter && repository !== repositoryFilter) continue;
      for (const change of await this.changeDirectories(repositoryPath)) {
        if (!CHANGE_NAME.test(change.split(sep).at(-1) ?? "")) continue;
        const record = await this.changeRecord(repositoryPath, change);
        const statuses = new Set(Object.values(record.documents).map((document) => document.status));
        if (statusFilter && !statuses.has(statusFilter)) continue;
        results.push(record);
      }
    }
    return results;
  }

  async show(changeId: string): Promise<ChangeRecord> {
    if (!CHANGE_ID.test(changeId)) throw new CommandError("expected <KEY>-<NNNN>");
    const matches: Array<{ repository: string; change: string }> = [];
    for (const repository of await this.repositoryDirectories()) {
      for (const change of await this.changeDirectories(repository)) {
        const name = change.split(sep).at(-1) ?? "";
        if (name.startsWith(`${changeId}-`) && CHANGE_NAME.test(name)) {
          matches.push({ repository, change });
        }
      }
    }
    if (matches.length === 0) throw new CommandError(`change not found: ${changeId}`);
    if (matches.length > 1) {
      const paths = matches.map(({ change }) => this.relativePath(change));
      throw new CommandError(
        `change ID '${changeId}' is used by more than one change folder: ${paths.join(", ")}`,
      );
    }
    return this.changeRecord(matches[0].repository, matches[0].change);
  }

  async nextChangeId(key: string): Promise<string> {
    if (!KEY.test(key)) throw new CommandError(`invalid repository key: ${key} (expected <KEY>)`);
    const used = new Set<number>();
    for (const repository of await this.repositoryDirectories()) {
      for (const change of await this.changeDirectories(repository)) {
        const match = NUMBER_PREFIX.exec(change.split(sep).at(-1) ?? "");
        if (match?.[1] === key) used.add(Number(match[2]));
      }
    }
    let number = 1;
    while (used.has(number)) number += 1;
    return `${key}-${String(number).padStart(4, "0")}`;
  }

  async validateDocument(
    path: string,
    kind: DocumentKind,
    errors: string[],
  ): Promise<Frontmatter | null> {
    const { values, errors: parseErrors } = await this.readFrontmatter(path);
    errors.push(...parseErrors);
    if (values === null) return null;

    for (const key of Object.keys(values)) {
      if (!FIELDS[kind].has(key)) {
        errors.push(`${this.relativePath(path)}: unknown frontmatter field '${key}'`);
      }
    }

    const ticket = values.ticket;
    if (kind === "spec" && ticket !== undefined && !/^[A-Z][A-Z0-9]*-[0-9]+$/.test(ticket)) {
      errors.push(`${this.relativePath(path)}: ticket must look like ABC-123`);
    }
    if (kind === "spec") this.validateImplementationFields(path, values, errors);

    const status = values.status;
    if (!status || !STATUSES[kind].has(status as never)) {
      const allowed = [...STATUSES[kind]].sort().join(", ");
      errors.push(`${this.relativePath(path)}: invalid or missing status; expected one of ${allowed}`);
    }

    const approvalRequired = status === "approved" || status === "done";
    const approvalDate = values.approved;
    if (approvalRequired && approvalDate === undefined) {
      errors.push(`${this.relativePath(path)}: status '${status}' requires approved date`);
    } else if (!approvalRequired && approvalDate !== undefined) {
      errors.push(`${this.relativePath(path)}: approved is only allowed when status is approved or done`);
    }
    if (approvalDate !== undefined) {
      const date = new Date(`${approvalDate}T00:00:00.000Z`);
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(approvalDate) ||
        Number.isNaN(date.valueOf()) ||
        date.toISOString().slice(0, 10) !== approvalDate
      ) {
        errors.push(`${this.relativePath(path)}: approved must be a valid YYYY-MM-DD date`);
      }
    }

    const reason = values.reason;
    if (kind === "spec") {
      if (status === "abandoned" && !reason) {
        errors.push(`${this.relativePath(path)}: abandoned status requires a reason`);
      } else if (status !== "abandoned" && reason !== undefined) {
        errors.push(`${this.relativePath(path)}: reason is only allowed when status is abandoned`);
      }
    }
    return values;
  }

  validateImplementationFields(path: string, values: Frontmatter, errors: string[]): void {
    const file = this.relativePath(path);
    const { remote, branch } = values;
    const mergeRequest = values["merge-request"];
    const mergeRequestStatus = values["merge-request-status"];
    if (remote !== undefined && branch === undefined) errors.push(`${file}: remote requires branch`);
    if (branch !== undefined && remote === undefined) errors.push(`${file}: branch requires remote`);
    if (mergeRequest !== undefined && remote === undefined && branch === undefined) {
      errors.push(`${file}: merge-request requires remote and branch`);
    }
    if (mergeRequest !== undefined && mergeRequestStatus === undefined) {
      errors.push(`${file}: merge-request requires merge-request-status`);
    }
    if (mergeRequestStatus !== undefined && mergeRequest === undefined) {
      errors.push(`${file}: merge-request-status requires merge-request`);
    }
    if (mergeRequestStatus !== undefined && !MERGE_REQUEST_STATUSES.has(mergeRequestStatus)) {
      const allowed = [...MERGE_REQUEST_STATUSES].sort().join(", ");
      errors.push(`${file}: merge-request-status must be one of ${allowed}`);
    }
    if (
      remote !== undefined &&
      (/[?#]/.test(remote) || ![HTTPS_URL, SSH_URL, SCP_REMOTE].some((form) => form.test(remote)))
    ) {
      errors.push(`${file}: remote must be an https://, ssh://, or user@host:path URL without credentials, query, or fragment`);
    }
    if (mergeRequest !== undefined && !HTTPS_URL.test(mergeRequest)) {
      errors.push(`${file}: merge-request must be an https:// URL without user information`);
    }
    if (
      branch !== undefined &&
      (/\s/.test(branch) || branch.includes("..") || /^[-/]/.test(branch) || /(?:\/|\.lock)$/.test(branch))
    ) {
      errors.push(`${file}: branch must not contain spaces or '..', start with '-' or '/', or end with '/' or '.lock'`);
    }
  }

  async check(): Promise<CheckResult> {
    const errors: string[] = [];
    const warnings: string[] = [];
    const repositoriesByKey = new Map<string, Set<string>>();
    const foldersByChangeId = new Map<string, string[]>();
    if (!(await this.isDirectory(this.root))) {
      return { errors: [`Logbook root not found: ${this.root}`], warnings };
    }
    if (!(await this.isDirectory(this.changesRoot))) {
      warnings.push(`${CHANGES_DIR}/ not found; the Logbook has no changes. Set it up with: git init ${CHANGES_DIR}, or git clone <url> ${CHANGES_DIR}`);
    } else if (!(await this.exists(resolve(this.changesRoot, ".git")))) {
      warnings.push(
        `${CHANGES_DIR}/ is not a Git repository; approvals cannot be committed. Set it up with: git init ${CHANGES_DIR}, or git clone <url> ${CHANGES_DIR}`,
      );
    }

    const rootEntries = await readdir(this.root, { withFileTypes: true });
    const rootFolders = rootEntries
      .filter(
        (entry) =>
          entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== CHANGES_DIR && !TOOL_DIRS.has(entry.name),
      )
      .map((entry) => resolve(this.root, entry.name))
      .sort();
    for (const folder of rootFolders) {
      for (const change of await this.changeDirectories(folder)) {
        if (NUMBER_PREFIX.test(change.split(sep).at(-1) ?? "")) {
          const path = this.relativePath(change);
          errors.push(`change folder outside ${CHANGES_DIR}/: ${path}; move it to ${CHANGES_DIR}/${path}`);
        }
      }
    }

    for (const repository of await this.repositoryDirectories()) {
      const repositoryName = repository.split(sep).at(-1) ?? repository;
      if (!REPOSITORY_ID.test(repositoryName)) {
        errors.push(`invalid repository folder name: ${repositoryName} (expected lowercase kebab-case)`);
      }

      const repositoryKeys = new Set<string>();
      for (const change of await this.changeDirectories(repository)) {
        const changeName = change.split(sep).at(-1) ?? change;
        const match = CHANGE_NAME.exec(changeName);
        if (!match?.groups?.key || !match.groups.number) {
          errors.push(
            `invalid change folder name: ${this.relativePath(change)} (expected <KEY>-<NNNN>-<lowercase-kebab-case-slug>)`,
          );
        } else {
          const key = match.groups.key;
          const number = match.groups.number;
          if (Number(number) === 0) {
            errors.push(`invalid change folder number in ${this.relativePath(change)}: numbering starts at 0001`);
          }
          repositoryKeys.add(key);
          const repositories = repositoriesByKey.get(key) ?? new Set<string>();
          repositories.add(repositoryName);
          repositoriesByKey.set(key, repositories);
          const changeId = `${key}-${number}`;
          const folders = foldersByChangeId.get(changeId) ?? [];
          folders.push(this.relativePath(change));
          foldersByChangeId.set(changeId, folders);
        }

        let entries;
        try {
          entries = await readdir(change, { withFileTypes: true });
        } catch (error) {
          errors.push(`cannot read ${this.relativePath(change)}: ${String(error)}`);
          continue;
        }
        for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
          if (!ALLOWED_FILES.has(entry.name)) {
            errors.push(`unexpected entry in ${this.relativePath(change)}: ${entry.name}`);
          } else if (!entry.isFile()) {
            errors.push(`document path is not a file: ${this.relativePath(resolve(change, entry.name))}`);
          }
        }

        for (const required of ["spec.md", "plan.md"]) {
          if (!(await this.isFile(resolve(change, required)))) {
            errors.push(`missing required document: ${this.relativePath(resolve(change, required))}`);
          }
        }

        const metadata = {} as Record<DocumentKind, Frontmatter | null>;
        for (const kind of DOCUMENTS) {
          const path = resolve(change, `${kind}.md`);
          metadata[kind] = (await this.isFile(path))
            ? await this.validateDocument(path, kind, errors)
            : null;
        }

        const specStatus = metadata.spec?.status;
        const planStatus = metadata.plan?.status;
        const tasksStatus = metadata.tasks?.status;
        if (specStatus && STATUSES.spec.has(specStatus as never) && specStatus !== "abandoned") {
          const specIsApproved = specStatus === "approved" || specStatus === "done";
          const planIsApproved = planStatus === "approved";
          if (specIsApproved !== planIsApproved) {
            errors.push(`specification and plan approval states differ in ${this.relativePath(change)}`);
          } else if (specIsApproved && metadata.plan !== null) {
            if (metadata.spec?.approved !== metadata.plan.approved) {
              errors.push(`specification and plan approval dates differ in ${this.relativePath(change)}`);
            }
          }
        }

        if (
          metadata.tasks !== null &&
          specStatus !== "abandoned" &&
          ((specStatus !== "approved" && specStatus !== "done") || planStatus !== "approved")
        ) {
          errors.push(`task list requires an approved specification and plan in ${this.relativePath(change)}`);
        }
        if (specStatus === "done" && tasksStatus !== "approved") {
          errors.push(`done specification requires an approved task list in ${this.relativePath(change)}`);
        }
      }

      if (repositoryKeys.size > 1) {
        errors.push(
          `repository folder '${repositoryName}' uses more than one key: ${[...repositoryKeys].sort().join(", ")}`,
        );
      }
    }

    const sortedRepositoriesByKey = [...repositoriesByKey.entries()].sort(([left], [right]) => left.localeCompare(right));
    for (const [key, repositories] of sortedRepositoriesByKey) {
      if (repositories.size > 1) {
        errors.push(`key '${key}' is used in more than one repository folder: ${[...repositories].sort().join(", ")}`);
      }
    }
    const sortedFoldersByChangeId = [...foldersByChangeId.entries()].sort(([left], [right]) => left.localeCompare(right));
    for (const [changeId, folders] of sortedFoldersByChangeId) {
      if (folders.length > 1) {
        errors.push(`change ID '${changeId}' is used by more than one change folder: ${folders.join(", ")}`);
      }
    }
    return { errors, warnings };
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
      logbook.requireRepositoryId(options.repository);
      logbook.requireSlug(options.slug);
      const next = await logbook.nextChangeId(options.key);
      const path = logbook.changePath(options.repository, next, options.slug);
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
