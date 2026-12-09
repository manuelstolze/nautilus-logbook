import type { DocumentKind } from "../domain/change.ts";
import type { Snapshot } from "../domain/snapshot.ts";

/** A document file to write, with its path relative to its volume. */
type DocumentFile = { path: string; text: string };
/** A document file as it was before a write. `null` means it did not exist. */
type PreviousFile = { path: string; text: string | null };

/** A registered volume; `insideRoot` tells whether its path is the Logbook root or lies inside it. */
export type VolumeRegistration = { name: string; path: string; insideRoot: boolean };

/** Reads and registers volumes in the machine-local registry. Paths are not command output. */
export interface VolumeRegistry {
  list(): Promise<VolumeRegistration[]>;
  /** Checks whether a volume name and path can be registered without changing the registry. */
  validate(name: string, path: string): Promise<VolumeRegistration>;
  register(name: string, path: string): Promise<VolumeRegistration>;
  /** Removes a registration only when its path still matches. */
  unregister(name: string, path: string): Promise<void>;
}

/** Reads the Logbook root and one volume, and writes documents and key records relative to that volume. */
export interface ChangeStore {
  /** Reads the whole Logbook. Read errors become data in the snapshot. */
  load(): Promise<Snapshot>;
  /** The text of a document template. */
  readTemplate(kind: DocumentKind): Promise<string>;
  /** Writes documents relative to this volume, creating their folders when needed. */
  writeDocuments(files: DocumentFile[]): Promise<void>;
  /**
   * Writes a repository's key record, creating the repository folder when
   * needed, and returns its path relative to this volume.
   */
  writeKeyRecord(repositoryId: string, text: string): Promise<string>;
  /**
   * Writes back the previous bytes of documents and key records, removes files
   * that did not exist, and removes the folders left empty.
   */
  restore(previous: PreviousFile[]): Promise<void>;
}

/**
 * The outcome of a Git call. `rejected` is a push the remote refused or a
 * pull that is not a fast-forward; `changed` tells whether a pull or push
 * moved a branch.
 */
type GitOutcome =
  | { type: "ok"; changed: boolean }
  | { type: "rejected" }
  | { type: "conflict" }
  | { type: "unreachable"; message: string }
  | { type: "timeout" }
  | { type: "failed"; message: string };

type CloneOutcome =
  | { type: "ok"; changed: true }
  | { type: "not-empty" }
  | { type: "unreachable"; message: string }
  | { type: "timeout" }
  | { type: "failed"; message: string };

type SetRemoteOutcome =
  { type: "ok"; changed: boolean } | { type: "different-origin" } | { type: "failed"; message: string };
type OriginOutcome = { type: "ok"; remote: string | null } | { type: "failed"; message: string };

type CommitOutcome = { type: "ok"; commit: string } | { type: "failed"; message: string };

type RemoteCommitsOutcome =
  | { type: "ok"; hasCommits: boolean }
  | { type: "failed"; reason: "unreachable" | "timeout" | "invalid-output"; message: string };

type LockOutcome = { type: "ok"; release(): Promise<void> } | { type: "locked"; lock: string };

/** Git for one volume, including the lock that its write commands hold. */
export interface ChangesGit {
  /** Whether this volume is a Git repository of its own. */
  isRepository(): Promise<boolean>;
  /** The upstream of the current branch, such as `origin/main`, or null without one. */
  upstream(): Promise<string | null>;
  /** Commit counts on each side of the last fetched upstream, or null without one. */
  aheadBehind(): Promise<{ ahead: number; behind: number } | null>;
  /** The paths, relative to this volume, that have uncommitted edits or are untracked. */
  isDirty(paths: string[]): Promise<string[]>;
  /** Seconds since the remote was last fetched, or null when it never was. */
  secondsSinceFetch(): Promise<number | null>;
  fetchRemote(): Promise<GitOutcome>;
  /** Fast-forwards the branch to its fetched upstream; `rejected` when they diverged. */
  pullFastForward(): Promise<GitOutcome>;
  /** Rebases the local commits onto the fetched upstream; `conflict` leaves the rebase to abort. */
  rebaseOntoUpstream(): Promise<GitOutcome>;
  abortRebase(): Promise<GitOutcome>;
  /** Pushes the branch to its upstream, never with force; `rejected` when the remote has other commits. */
  push(): Promise<GitOutcome>;
  /** The current commit and tracked remote when the fetched upstream contains it. */
  publishedHead(): Promise<{ remote: string; commit: string } | null>;
  /** The commit of the current branch, for example after a rebase moved a new commit. */
  head(): Promise<string>;
  /** Stages and commits only these paths. */
  commit(paths: string[], message: string): Promise<CommitOutcome>;
  /**
   * Removes the last commit of the branch, which was not pushed, and sets the
   * paths it changed back to the commit before it, in the index and the
   * working tree.
   */
  undoLastCommit(): Promise<GitOutcome>;
  /** Clones a remote into this volume path, refusing a non-empty path. */
  clone(remote: string): Promise<CloneOutcome>;
  /** Removes the clone made by this adapter and restores a pre-existing empty folder. */
  rollbackClone(): Promise<GitOutcome>;
  /** The URL configured as `origin`, or null when it is not configured. */
  origin(): Promise<OriginOutcome>;
  /** Sets `origin`, or reports when it already points to a different remote. */
  setRemote(remote: string): Promise<SetRemoteOutcome>;
  /** Creates an empty Git repository at this volume path when it has none. */
  init(): Promise<void>;
  /** Makes an empty commit. */
  commitEmpty(message: string): Promise<CommitOutcome>;
  /** Undoes the init, origin, and empty commit this adapter made. */
  rollbackInit(): Promise<GitOutcome>;
  /** Pushes the current branch and sets its upstream to `origin`. */
  pushUpstream(): Promise<GitOutcome>;
  /** Whether a remote has any branch or tag refs. */
  remoteHasCommits(remote: string): Promise<RemoteCommitsOutcome>;
  /** Takes the lock in this volume, waiting up to `timeoutSeconds`. */
  lock(timeoutSeconds: number): Promise<LockOutcome>;
}

export type Volume = { name: string; store: ChangeStore; git: ChangesGit };
export type VolumePorts = { rootStore: ChangeStore; volumes: Volume[] };
