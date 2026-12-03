import type { DocumentKind } from "./change.ts";
import type { KeyRecord } from "./key-record.ts";

// Everything the commands read from a volume, loaded at once by its change store.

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

/**
 * A target repository folder in one volume, with its change folders and its
 * key record: the parsed record, or why `repository.toml` is malformed. Both
 * are absent when the folder has no key record.
 */
export type RepositoryFolder = {
  volume: string;
  name: string;
  changes: ChangeFolder[];
  keyRecord?: KeyRecord;
  keyRecordError?: string;
};

/** A folder at the Logbook root that `check` scans for the old layout, with its subfolder names. */
export type RootFolder = { name: string; subfolders: string[] };

export type VolumeSnapshot = { name: string; exists: boolean; isGitRepository: boolean };

export type Snapshot = {
  /** The Logbook root as the store sees it, for the message when it is missing. */
  root: string;
  rootExists: boolean;
  /** The root folders to scan, sorted by name, or why the root could not be read. */
  rootFolders: RootFolder[] | { error: string };
  /** Registered volumes and their local state. */
  volumes: VolumeSnapshot[];
  /** The repository folders from all registered volumes, sorted by volume and name. */
  repositories: RepositoryFolder[];
};
