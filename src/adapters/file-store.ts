import { mkdir, readdir, readFile, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { ChangeStore } from "../commands/ports.ts";
import { CHANGES_DIR, DOCUMENTS, TOOL_DIRS, type DocumentKind } from "../domain/change.ts";
import type { ChangeFolder, DocumentRead, RepositoryFolder, RootFolder, Snapshot } from "../domain/snapshot.ts";

type DocumentFile = Parameters<ChangeStore["writeDocuments"]>[0][number];
type PreviousFile = Parameters<ChangeStore["restore"]>[0][number];

// The change store on the file system. It runs no Git command, reads nothing
// outside the Logbook root, and writes only documents in `changes/`.

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/** The names of the folders in `path`, sorted. A folder that cannot be read has none. */
async function subfolders(path: string): Promise<string[]> {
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

/** Reads a document and decodes it as strict UTF-8. */
async function readDocument(path: string): Promise<DocumentRead> {
  if (!(await isFile(path))) return { type: "missing" };
  try {
    const bytes = await readFile(path);
    return { type: "text", text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch (error) {
    return { type: "unreadable", error: String(error) };
  }
}

async function changeFolder(repository: string, name: string): Promise<ChangeFolder> {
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
  for (const kind of DOCUMENTS) documents[kind] = await readDocument(resolve(path, `${kind}.md`));
  return { name, entries, documents };
}

export class FileStore implements ChangeStore {
  readonly root: string;
  readonly changesRoot: string;

  constructor(root: string) {
    this.root = resolve(root);
    this.changesRoot = resolve(this.root, CHANGES_DIR);
  }

  async load(): Promise<Snapshot> {
    const snapshot: Snapshot = {
      root: this.root,
      rootExists: await isDirectory(this.root),
      changesExists: false,
      changesIsGitRepository: false,
      rootFolders: [],
      repositories: [],
    };
    if (!snapshot.rootExists) return snapshot;
    snapshot.changesExists = await isDirectory(this.changesRoot);
    snapshot.changesIsGitRepository = snapshot.changesExists && (await exists(resolve(this.changesRoot, ".git")));
    snapshot.rootFolders = await this.rootFolders();
    if (snapshot.changesExists) snapshot.repositories = await this.repositories();
    return snapshot;
  }

  async readTemplate(kind: DocumentKind): Promise<string> {
    return readFile(resolve(this.root, "templates", `${kind}.md`), "utf8");
  }

  async writeDocuments(files: DocumentFile[]): Promise<void> {
    for (const { path, text } of files) {
      const target = this.documentPath(path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, text, "utf8");
    }
  }

  async restore(previous: PreviousFile[]): Promise<void> {
    for (const { path, text } of previous) {
      const target = this.documentPath(path);
      if (text === null) await rm(target, { force: true });
      else await writeFile(target, text, "utf8");
    }
    // Remove the change and repository folders that a write created and left empty.
    for (const { path } of previous) {
      for (let folder = dirname(this.documentPath(path)); folder !== this.changesRoot; folder = dirname(folder)) {
        try {
          await rmdir(folder);
        } catch {
          break;
        }
      }
    }
  }

  /** The absolute path of a document path relative to `changes/`. Throws for a path outside it. */
  private documentPath(path: string): string {
    const target = resolve(this.changesRoot, path);
    if (!target.startsWith(`${this.changesRoot}/`) || dirname(target) === this.changesRoot) {
      throw new Error(`not a document path in ${CHANGES_DIR}/: ${path}`);
    }
    return target;
  }

  /** The folders at the root that may hold change folders in the old layout. */
  private async rootFolders(): Promise<Snapshot["rootFolders"]> {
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
    for (const name of names) folders.push({ name, subfolders: await subfolders(resolve(this.root, name)) });
    return folders;
  }

  private async repositories(): Promise<RepositoryFolder[]> {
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
      for (const change of await subfolders(path)) changes.push(await changeFolder(path, change));
      repositories.push({ name, changes });
    }
    return repositories;
  }
}
