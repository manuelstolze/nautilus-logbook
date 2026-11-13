import type { ChangeStore } from "../../src/commands/ports.ts";
import { DOCUMENTS, type DocumentKind } from "../../src/domain/change.ts";
import type { ChangeFolder, DocumentRead, FolderEntry, RootFolder, Snapshot } from "../../src/domain/snapshot.ts";

type FakeChange = {
  documents: Record<DocumentKind, DocumentRead>;
  extraEntries: FolderEntry[];
  folderError: string | null;
};

/** The text of a document with this frontmatter body between the `---` lines. */
export function documentText(frontmatter: string): string {
  return `---\n${frontmatter}\n---\n\n# Document\n`;
}

/** An in-memory change store for use-case tests. It builds a Snapshot from literals. */
export class MemoryStore implements ChangeStore {
  root = "/logbook";
  rootExists = true;
  changesExists = true;
  changesIsGitRepository = true;
  rootFolders: RootFolder[] | { error: string } = [];
  private readonly repositories = new Map<string, Map<string, FakeChange>>();

  /** Adds an empty repository folder in `changes/`. */
  addRepository(repository: string): this {
    if (!this.repositories.has(repository)) this.repositories.set(repository, new Map());
    return this;
  }

  /**
   * Adds a change folder. Each document is its frontmatter body; a document
   * left out is missing. By default the specification and plan are drafts.
   */
  addChange(
    repository: string,
    folder: string,
    documents: Partial<Record<DocumentKind, string>> = { spec: "status: draft", plan: "status: draft" },
  ): this {
    this.addRepository(repository);
    const change: FakeChange = {
      documents: { spec: { type: "missing" }, plan: { type: "missing" }, tasks: { type: "missing" } },
      extraEntries: [],
      folderError: null,
    };
    this.repositories.get(repository)!.set(folder, change);
    for (const [kind, frontmatter] of Object.entries(documents) as Array<[DocumentKind, string]>) {
      this.setDocument(repository, folder, kind, documentText(frontmatter));
    }
    return this;
  }

  /** Sets a document's whole text. */
  setDocument(repository: string, folder: string, kind: DocumentKind, text: string): this {
    this.change(repository, folder).documents[kind] = { type: "text", text };
    return this;
  }

  /** Makes a document exist but fail to read with this error. */
  setReadError(repository: string, folder: string, kind: DocumentKind, error: string): this {
    this.change(repository, folder).documents[kind] = { type: "unreadable", error };
    return this;
  }

  /** Adds an entry other than a document file, such as `notes.txt` or a folder. */
  addEntry(repository: string, folder: string, name: string, isFile = true): this {
    this.change(repository, folder).extraEntries.push({ name, isFile });
    return this;
  }

  /** Makes a change folder fail to list its entries with this error. */
  setFolderError(repository: string, folder: string, error: string): this {
    this.change(repository, folder).folderError = error;
    return this;
  }

  /** Adds a folder at the Logbook root that `check` scans, with its subfolders. */
  addRootFolder(name: string, subfolders: string[]): this {
    if ("error" in this.rootFolders) this.rootFolders = [];
    this.rootFolders.push({ name, subfolders });
    return this;
  }

  async load(): Promise<Snapshot> {
    const byName = <T>(entries: Iterable<[string, T]>) => [...entries].sort(([left], [right]) => (left < right ? -1 : 1));
    const repositories = this.changesExists
      ? byName(this.repositories).map(([name, changes]) => ({
          name,
          changes: byName(changes).map(([folder, change]) => this.changeFolder(folder, change)),
        }))
      : [];
    const rootFolders = "error" in this.rootFolders
      ? { ...this.rootFolders }
      : [...this.rootFolders].sort((left, right) => (left.name < right.name ? -1 : 1));
    return structuredClone({
      root: this.root,
      rootExists: this.rootExists,
      changesExists: this.changesExists,
      changesIsGitRepository: this.changesExists && this.changesIsGitRepository,
      rootFolders,
      repositories,
    });
  }

  private change(repository: string, folder: string): FakeChange {
    const change = this.repositories.get(repository)?.get(folder);
    if (!change) throw new Error(`no change folder ${repository}/${folder} in the fake store`);
    return change;
  }

  private changeFolder(name: string, change: FakeChange): ChangeFolder {
    const documents = DOCUMENTS.filter((kind) => change.documents[kind].type !== "missing").map((kind) => ({
      name: `${kind}.md`,
      isFile: true,
    }));
    const entries = change.folderError === null
      ? [...documents, ...change.extraEntries].sort((left, right) => left.name.localeCompare(right.name))
      : { error: change.folderError };
    return { name, entries, documents: { ...change.documents } };
  }
}
