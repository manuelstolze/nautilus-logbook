import { mkdir, readdir, readFile, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { basename, dirname, relative, resolve } from "node:path";
import type { ChangeStore } from "../commands/ports.ts";
import { ALLOWED_FILES, DOCUMENTS, REPOSITORY_ID, TOOL_DIRS, type DocumentKind } from "../domain/change.ts";
import { KEY_RECORD_FILE, parseKeyRecord } from "../domain/key-record.ts";
import type { ChangeFolder, DocumentRead, RepositoryFolder, RootFolder, Snapshot } from "../domain/snapshot.ts";
import { isMissingFile } from "./missing-file.ts";

type DocumentFile = Parameters<ChangeStore["writeDocuments"]>[0][number];
type PreviousFile = Parameters<ChangeStore["restore"]>[0][number];

// The change store reads one volume and the Logbook root, and writes only
// documents and key records whose paths are relative to that volume.

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch (error) {
    if (isMissingFile(error)) return false;
    throw error;
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (isMissingFile(error)) return false;
    throw error;
  }
}

function safeError(error: unknown): string {
  const value = error as NodeJS.ErrnoException;
  if (value.code) return `${value.name ?? "Error"}: ${value.code}`;
  return error instanceof Error ? `${error.name}: ${error.message}` : "unknown error";
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch (error) {
    if (isMissingFile(error)) return false;
    throw error;
  }
}

/** The names of the folders in `path`, sorted. A missing folder has none. */
async function subfolders(path: string): Promise<string[]> {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if (isMissingFile(error)) return [];
    throw error;
  }
}

/** Reads a document and decodes it as strict UTF-8. */
async function readDocument(path: string): Promise<DocumentRead> {
  if (!(await isFile(path))) return { type: "missing" };
  try {
    const bytes = await readFile(path);
    return { type: "text", text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch (error) {
    // Any read or decode failure is reported as an unreadable document.
    return { type: "unreadable", error: safeError(error) };
  }
}

async function changeFolder(repository: string, name: string, volumeRoot: string): Promise<ChangeFolder> {
  const path = resolve(volumeRoot, repository, name);
  let entries: ChangeFolder["entries"];
  try {
    const items = await readdir(path, { withFileTypes: true });
    entries = items
      .sort((left, right) => left.name.localeCompare(right.name))
      .map((entry) => ({ name: entry.name, isFile: entry.isFile() }));
  } catch (error) {
    // Any listing failure is reported in the snapshot, which `check` shows.
    entries = { error: safeError(error) };
  }
  const documents = {} as Record<DocumentKind, DocumentRead>;
  for (const kind of DOCUMENTS) documents[kind] = await readDocument(resolve(path, `${kind}.md`));
  return { name, entries, documents };
}

/** A repository's key record, why it is malformed, or nothing when the folder has none. */
async function keyRecord(path: string): Promise<Pick<RepositoryFolder, "keyRecord" | "keyRecordError">> {
  const read = await readDocument(path);
  if (read.type === "missing") return {};
  if (read.type === "unreadable") return { keyRecordError: `cannot read ${KEY_RECORD_FILE}: ${read.error}` };
  const parsed = parseKeyRecord(read.text);
  return parsed.record === undefined ? { keyRecordError: parsed.error } : { keyRecord: parsed.record };
}

export class FileStore implements ChangeStore {
  readonly root: string;
  readonly volumeRoot: string | null;
  readonly volumeName: string | null;

  constructor(root: string, volumeRoot: string | null, volumeName: string | null) {
    this.root = resolve(root);
    this.volumeRoot = volumeRoot === null ? null : resolve(volumeRoot);
    this.volumeName = volumeName;
  }

  async load(): Promise<Snapshot> {
    const rootExists = await isDirectory(this.root);
    const snapshot: Snapshot = {
      root: this.root,
      rootExists,
      rootFolders: [],
      volumes: [],
      repositories: [],
    };
    if (!rootExists) return snapshot;
    snapshot.rootFolders = await this.rootFolders();
    if (this.volumeRoot === null || this.volumeName === null) return snapshot;
    const exists = await isDirectory(this.volumeRoot);
    snapshot.volumes = [
      {
        name: this.volumeName,
        exists,
        isGitRepository: exists && (await this.isGitRepository()),
      },
    ];
    if (exists) snapshot.repositories = await this.repositories(this.volumeRoot, this.volumeName);
    return snapshot;
  }

  async readTemplate(kind: DocumentKind): Promise<string> {
    return readFile(resolve(this.root, "templates", `${kind}.md`), "utf8");
  }

  async writeDocuments(files: DocumentFile[]): Promise<void> {
    for (const { path, text } of files) {
      const target = this.documentPath(path);
      try {
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, text, "utf8");
      } catch (error) {
        throw new Error(`cannot write ${path}: ${safeError(error)}`, { cause: error });
      }
    }
  }

  async writeKeyRecord(repositoryId: string, text: string): Promise<string> {
    const path = `${repositoryId}/${KEY_RECORD_FILE}`;
    const target = this.keyRecordPath(path);
    try {
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, text, "utf8");
    } catch (error) {
      throw new Error(`cannot write ${path}: ${safeError(error)}`, { cause: error });
    }
    return path;
  }

  async restore(previous: PreviousFile[]): Promise<void> {
    for (const { path, text } of previous) {
      const target = this.writablePath(path);
      try {
        if (text === null) await rm(target, { force: true });
        else await writeFile(target, text, "utf8");
      } catch (error) {
        throw new Error(`cannot restore ${path}: ${safeError(error)}`, { cause: error });
      }
    }
    for (const { path } of previous) {
      for (let folder = dirname(this.writablePath(path)); folder !== this.volumeRoot; folder = dirname(folder)) {
        try {
          await rmdir(folder);
        } catch (error) {
          if (isMissingFile(error) || ["ENOTEMPTY", "EEXIST"].includes((error as NodeJS.ErrnoException).code ?? ""))
            break;
          throw error;
        }
      }
    }
  }

  private async isGitRepository(): Promise<boolean> {
    return this.volumeRoot !== null && (await exists(resolve(this.volumeRoot, ".git")));
  }

  /** The absolute path of a document path relative to the volume. */
  private documentPath(path: string): string {
    if (this.volumeRoot === null) throw new Error("no volume is configured for document writes");
    const target = resolve(this.volumeRoot, path);
    const fromRoot = relative(this.volumeRoot, target);
    if (
      !fromRoot ||
      fromRoot === ".." ||
      fromRoot.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) ||
      dirname(target) === this.volumeRoot ||
      !ALLOWED_FILES.has(basename(target))
    ) {
      throw new Error(`not a document path in this volume: ${path}`);
    }
    return target;
  }

  /** The absolute path of a key record path, `<repository-id>/repository.toml`, relative to the volume. */
  private keyRecordPath(path: string): string {
    if (this.volumeRoot === null) throw new Error("no volume is configured for key record writes");
    const [repository, file, ...rest] = path.split("/");
    if (rest.length > 0 || file !== KEY_RECORD_FILE || !REPOSITORY_ID.test(repository)) {
      throw new Error(`not a key record path in this volume: ${path}`);
    }
    return resolve(this.volumeRoot, repository, KEY_RECORD_FILE);
  }

  /** The absolute path of a document or key record path relative to the volume. */
  private writablePath(path: string): string {
    return path.endsWith(`/${KEY_RECORD_FILE}`) ? this.keyRecordPath(path) : this.documentPath(path);
  }

  /** The folders at the Logbook root that may hold change folders in the old layout. */
  private async rootFolders(): Promise<Snapshot["rootFolders"]> {
    let names: string[];
    try {
      const entries = await readdir(this.root, { withFileTypes: true });
      names = entries
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && !TOOL_DIRS.has(entry.name))
        .map((entry) => entry.name)
        .sort();
    } catch (error) {
      // Any listing failure is reported in the snapshot, which `check` shows.
      return { error: safeError(error) };
    }
    const folders: RootFolder[] = [];
    for (const name of names) folders.push({ name, subfolders: await subfolders(resolve(this.root, name)) });
    return folders;
  }

  private async repositories(volumeRoot: string, volume: string): Promise<RepositoryFolder[]> {
    let names: string[];
    try {
      const entries = await readdir(volumeRoot, { withFileTypes: true });
      names = entries
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "__pycache__")
        .map((entry) => entry.name)
        .sort();
    } catch (error) {
      if (isMissingFile(error)) return [];
      throw error;
    }
    const repositories: RepositoryFolder[] = [];
    for (const name of names) {
      const path = resolve(volumeRoot, name);
      const changes: ChangeFolder[] = [];
      for (const change of await subfolders(path)) changes.push(await changeFolder(name, change, volumeRoot));
      repositories.push({ volume, name, changes, ...(await keyRecord(resolve(path, KEY_RECORD_FILE))) });
    }
    return repositories;
  }
}
