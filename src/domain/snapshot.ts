import type { DocumentKind } from "./change.ts";

// Everything the commands read from the Logbook, loaded at once by the change store.

/** One document in a change folder: not a file, its text, or why it could not be read. */
export type DocumentRead =
  | { type: "missing" }
  | { type: "text"; text: string }
  | { type: "unreadable"; error: string };

/** An entry in a change folder. */
export type FolderEntry = { name: string; isFile: boolean };

export type ChangeFolder = {
  name: string;
  /** The entries, sorted by name, or why the folder could not be read. */
  entries: FolderEntry[] | { error: string };
  documents: Record<DocumentKind, DocumentRead>;
};

/** A repository folder in `changes/` with its change folders, sorted by name. */
export type RepositoryFolder = { name: string; changes: ChangeFolder[] };

/** A folder at the Logbook root that `check` scans for the old layout, with its subfolder names. */
export type RootFolder = { name: string; subfolders: string[] };

export type Snapshot = {
  /** The Logbook root as the store sees it, for the message when it is missing. */
  root: string;
  rootExists: boolean;
  /** Whether `changes/` is a folder. */
  changesExists: boolean;
  /** Whether `changes/.git` exists. */
  changesIsGitRepository: boolean;
  /** The root folders to scan, sorted by name, or why the root could not be read. */
  rootFolders: RootFolder[] | { error: string };
  /** The repository folders in `changes/`, sorted by name. */
  repositories: RepositoryFolder[];
};
