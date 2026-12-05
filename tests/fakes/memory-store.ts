import type { ChangeStore } from "../../src/commands/ports.ts";

type DocumentFile = Parameters<ChangeStore["writeDocuments"]>[0][number];
type PreviousFile = Parameters<ChangeStore["restore"]>[0][number];
import { DOCUMENTS, type DocumentKind } from "../../src/domain/change.ts";
import { KEY_RECORD_FILE, parseKeyRecord, renderKeyRecord } from "../../src/domain/key-record.ts";
import type {
  ChangeFolder,
  DocumentRead,
  FolderEntry,
  RepositoryFolder,
  RootFolder,
  Snapshot,
} from "../../src/domain/snapshot.ts";

type FakeChange = {
  documents: Record<DocumentKind, DocumentRead>;
  extraEntries: FolderEntry[];
  folderError: string | null;
};

/** The text of a document with this frontmatter body between the `---` lines. */
export function documentText(frontmatter: string): string {
  return `---\n${frontmatter}\n---\n\n# Document\n`;
}

/** An in-memory change store for use-case tests. It builds a snapshot for one volume. */
export class MemoryStore implements ChangeStore {
  root = "/logbook";
  rootExists = true;
  changesExists = true;
  changesIsGitRepository = true;
  rootFolders: RootFolder[] | { error: string } = [];
  templates: Record<DocumentKind, string> = {
    spec: "---\nstatus: draft\n---\n\n# Specification: <title>\n\n## Problem and outcome\n",
    plan: "---\nstatus: draft\n---\n\n# Plan: <title>\n\n## Approach\n",
    tasks: "---\nstatus: draft\n---\n\n# Tasks: <title>\n",
  };
  /** Every path that writeDocuments wrote, in order. */
  readonly written: string[] = [];
  private readonly repositories = new Map<string, Map<string, FakeChange>>();
  /** The text of each repository's key record file. */
  private readonly keyRecords = new Map<string, string>();

  readonly volumeName: string;

  constructor(volumeName = "private") {
    this.volumeName = volumeName;
  }

  /** Adds an empty target repository folder in this volume. */
  addRepository(repository: string): this {
    if (!this.repositories.has(repository)) this.repositories.set(repository, new Map());
    return this;
  }

  /** Sets a repository's key record text, or renders one open range from 1 for a key. */
  setKeyRecord(repository: string, keyOrText: string): this {
    this.addRepository(repository);
    const text = keyOrText.includes("\n")
      ? keyOrText
      : renderKeyRecord({ key: keyOrText, ranges: [{ key: keyOrText, first: 1 }] });
    this.keyRecords.set(repository, text);
    return this;
  }

  /** The text of a repository's key record, or null when it has none. */
  keyRecordText(repository: string): string | null {
    return this.keyRecords.get(repository) ?? null;
  }

  /** Adds a change folder. Each document is its frontmatter body; omitted documents are missing. */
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

  /** Adds a folder at the Logbook root that `check` scans. */
  addRootFolder(name: string, subfolders: string[]): this {
    if ("error" in this.rootFolders) this.rootFolders = [];
    this.rootFolders.push({ name, subfolders });
    return this;
  }

  /** The text of a document by its path relative to the volume, or null when it is missing. */
  text(path: string): string | null {
    const { repository, folder, kind } = this.parsePath(path);
    const document = this.repositories.get(repository)?.get(folder)?.documents[kind];
    return document?.type === "text" ? document.text : null;
  }

  async readTemplate(kind: DocumentKind): Promise<string> {
    return this.templates[kind];
  }

  async writeDocuments(files: DocumentFile[]): Promise<void> {
    for (const { path, text } of files) {
      const { repository, folder, kind } = this.parsePath(path);
      if (!this.repositories.get(repository)?.has(folder)) this.addChange(repository, folder, {});
      this.setDocument(repository, folder, kind, text);
      this.written.push(path);
    }
  }

  async writeKeyRecord(repositoryId: string, text: string): Promise<string> {
    this.setKeyRecord(repositoryId, text);
    const path = `${repositoryId}/${KEY_RECORD_FILE}`;
    this.written.push(path);
    return path;
  }

  async restore(previous: PreviousFile[]): Promise<void> {
    for (const { path, text } of previous) {
      if (path.endsWith(`/${KEY_RECORD_FILE}`)) {
        const repository = path.split("/")[0];
        if (text === null) {
          this.keyRecords.delete(repository);
          if (this.repositories.get(repository)?.size === 0) this.repositories.delete(repository);
        } else this.keyRecords.set(repository, text);
        continue;
      }
      const { repository, folder, kind } = this.parsePath(path);
      const change = this.change(repository, folder);
      change.documents[kind] = text === null ? { type: "missing" } : { type: "text", text };
      const empty = DOCUMENTS.every((document) => change.documents[document].type === "missing");
      if (empty && change.extraEntries.length === 0) this.repositories.get(repository)!.delete(folder);
      // As in a volume on disk, a repository folder left empty is removed too.
      if (this.repositories.get(repository)?.size === 0 && !this.keyRecords.has(repository))
        this.repositories.delete(repository);
    }
  }

  async load(): Promise<Snapshot> {
    const byName = <T>(entries: Iterable<[string, T]>) =>
      [...entries].sort(([left], [right]) => (left < right ? -1 : 1));
    const repositories = this.changesExists
      ? byName(this.repositories).map(([name, changes]): RepositoryFolder => ({
          volume: this.volumeName,
          name,
          changes: byName(changes).map(([folder, change]) => this.changeFolder(folder, change)),
          ...this.parsedKeyRecord(name),
        }))
      : [];
    const rootFolders =
      "error" in this.rootFolders
        ? { ...this.rootFolders }
        : [...this.rootFolders].sort((left, right) => (left.name < right.name ? -1 : 1));
    return structuredClone({
      root: this.root,
      rootExists: this.rootExists,
      rootFolders,
      volumes: [
        {
          name: this.volumeName,
          exists: this.changesExists,
          isGitRepository: this.changesExists && this.changesIsGitRepository,
        },
      ],
      repositories,
    });
  }

  private parsedKeyRecord(repository: string): Pick<RepositoryFolder, "keyRecord" | "keyRecordError"> {
    const text = this.keyRecords.get(repository);
    if (text === undefined) return {};
    const parsed = parseKeyRecord(text);
    return parsed.record === undefined ? { keyRecordError: parsed.error } : { keyRecord: parsed.record };
  }

  private parsePath(path: string): { repository: string; folder: string; kind: DocumentKind } {
    const [repository, folder, file, ...rest] = path.split("/");
    const kind = file?.replace(/\.md$/, "") as DocumentKind;
    if (rest.length > 0 || !DOCUMENTS.includes(kind)) throw new Error(`not a document path: ${path}`);
    return { repository, folder, kind };
  }

  private change(repository: string, folder: string): FakeChange {
    const change = this.repositories.get(repository)?.get(folder);
    if (!change) throw new Error(`no change folder ${repository}/${folder} in the fake volume`);
    return change;
  }

  private changeFolder(name: string, change: FakeChange): ChangeFolder {
    const documents = DOCUMENTS.filter((kind) => change.documents[kind].type !== "missing").map((kind) => ({
      name: `${kind}.md`,
      isFile: true,
    }));
    const entries =
      change.folderError === null
        ? [...documents, ...change.extraEntries].sort((left, right) => left.name.localeCompare(right.name))
        : { error: change.folderError };
    return { name, entries, documents: { ...change.documents } };
  }
}
