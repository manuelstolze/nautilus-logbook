import { CommandError, documentFile, DOCUMENTS, type DocumentKind } from "../domain/change.ts";
import { LogbookError, rewrap } from "../domain/errors.ts";
import type { NewTexts } from "../domain/edits.ts";
import { KEY_RECORD_FILE, renderKeyRecord } from "../domain/key-record.ts";
import { findChange } from "../domain/records.ts";
import type { Snapshot } from "../domain/snapshot.ts";
import { crossVolumeReferences } from "../domain/cross-volume.ts";
import { checkLogbook } from "../domain/validation.ts";
import type { Volume } from "./ports.ts";
import { loadSnapshot } from "./volume-set.ts";
import type { VolumePorts } from "./ports.ts";
import {
  emptyReport,
  LOCK_TIMEOUT_SECONDS,
  pull,
  push,
  syncs,
  type SyncReport,
  type RebaseCheck,
  type SyncSetting,
  type Unreachable,
} from "./sync.ts";

export type WritePorts = VolumePorts;
/**
 * What a write changes: files relative to one volume, documents or key records
 * (`<repository-id>/repository.toml`), and a commit message.
 */
export type VolumeWritePlan = {
  files: Array<{ path: string; text: string }>;
  message: string;
  /** Checks the edit's rules again when a rejected push rebased the new commit onto other commits. */
  verify?: RebaseCheck;
};
/** What a write command on a change changes. */
export type WritePlan = VolumeWritePlan & {
  changeId: string;
  /** Advice for the author; it never changes the write. */
  warnings?: string[];
};
/** The outcome of a write in one volume, with the snapshot after it. */
export type VolumeWriteResult = {
  volume: string;
  /** The paths the write changed, relative to the volume. Empty when nothing changed. */
  paths: string[];
  /** The new commit, or null when nothing changed. */
  commit: string | null;
  /** What the sync did, or null when the write did not sync. */
  sync: SyncReport | null;
  after: Snapshot;
};
export type WriteResult = {
  exitCode: 0;
  changeId: string;
  volume: string;
  /** The documents the command changed. Empty when nothing changed. */
  documents: DocumentKind[];
  /** The status of each document of the change after the command. */
  statuses: Partial<Record<DocumentKind, string>>;
  /** The new commit, or null when nothing changed. */
  commit: string | null;
  /** What the sync did, or null when the command did not sync. */
  sync: SyncReport | null;
  /** Advice about the written documents, empty when there is none. */
  warnings: string[];
};

/** How strictly a write syncs. By default it warns and works locally when the remote cannot be reached. */
export type WriteFlowOptions = {
  /** The change ID to locate in the merged snapshot, for existing-change writes. */
  changeId?: string;
  /** The chosen volume, for a new change. */
  volume?: string;
  /**
   * How the pull and push treat a remote that cannot be reached. With `fail`,
   * the write also refuses when syncing is off and there is an upstream.
   */
  unreachable?: Unreachable;
  /** When set, any error after the commit removes the commit. */
  undoOnPushFailure?: { outcome: string };
};

/** The files of an edit's new texts in a change folder. */
export function documentFiles(repository: string, folder: string, texts: NewTexts): WritePlan["files"] {
  return DOCUMENTS.filter((kind) => texts[kind] !== undefined).map((kind) => ({
    path: documentFile(repository, folder, kind),
    text: texts[kind]!,
  }));
}

/** Whether a path relative to a volume is a key record. */
function isKeyRecord(path: string): boolean {
  return path.endsWith(`/${KEY_RECORD_FILE}`);
}

function currentText(snapshot: Snapshot, volume: string, path: string): string | null {
  if (isKeyRecord(path)) {
    const repositoryId = path.slice(0, -KEY_RECORD_FILE.length - 1);
    const repository = snapshot.repositories.find(
      (candidate) => candidate.volume === volume && candidate.name === repositoryId,
    );
    if (repository?.keyRecordError !== undefined) {
      throw new CommandError(
        `the key record of ${volume}:${repositoryId} is malformed: ${repository.keyRecordError}`,
        "refused",
      );
    }
    return repository?.keyRecord === undefined ? null : renderKeyRecord(repository.keyRecord);
  }
  const [repository, folder, file] = path.split("/");
  const kind = file.replace(/\.md$/, "") as DocumentKind;
  const document = snapshot.repositories
    .find((candidate) => candidate.volume === volume && candidate.name === repository)
    ?.changes.find((change) => change.name === folder)?.documents[kind];
  return document?.type === "text" ? document.text : null;
}

/** Throws a CommandError unless this named volume is a Git repository. */
export async function requireRepository(volume: Volume): Promise<void> {
  if (!(await volume.git.isRepository()))
    throw new CommandError(`volume '${volume.name}' is not a Git repository`, "external");
}

/** Takes this volume's lock, runs `work`, and releases it in every case. */
export async function withLock<T>(volume: Volume, work: () => Promise<T>): Promise<T> {
  const lock = await volume.git.lock(LOCK_TIMEOUT_SECONDS);
  if (lock.type === "locked") {
    throw new CommandError(
      `another logbook command holds the lock for volume '${volume.name}'; waited ${LOCK_TIMEOUT_SECONDS} seconds`,
      "refused",
    );
  }
  try {
    return await work();
  } finally {
    await lock.release();
  }
}

async function undoCommit(volume: Volume, commit: string, outcome: string, error: unknown): Promise<never> {
  const reason = error instanceof Error ? error.message : String(error);
  const undone = await volume.git.undoLastCommit();
  if (undone.type !== "ok") {
    const why = undone.type === "failed" || undone.type === "unreachable" ? undone.message : undone.type;
    throw new CommandError(
      `the push failed (${reason}), and commit ${commit} in volume '${volume.name}' could not be removed: ${why}`,
      "external",
    );
  }
  throw rewrap(error, `${outcome}: ${reason}`);
}

/** Runs a write under the lock and sync rules of the volume that holds the change. */
export async function runWrite(
  ports: WritePorts,
  setting: SyncSetting,
  edit: (snapshot: Snapshot) => WritePlan | Promise<WritePlan>,
  options: WriteFlowOptions = {},
): Promise<WriteResult> {
  let changeId = "";
  let warnings: string[] = [];
  const result = await runVolumeWrite(
    ports,
    setting,
    async (snapshot) => {
      const plan = await edit(snapshot);
      changeId = plan.changeId;
      warnings = plan.warnings ?? [];
      return plan;
    },
    options,
  );
  const record = findChange(result.after, changeId);
  const statuses: Partial<Record<DocumentKind, string>> = {};
  for (const kind of DOCUMENTS) {
    if (record.documents[kind].status !== "missing") statuses[kind] = record.documents[kind].status;
  }
  const documents = DOCUMENTS.filter((kind) => result.paths.some((path) => path.endsWith(`/${kind}.md`)));
  return {
    exitCode: 0,
    changeId,
    volume: result.volume,
    documents,
    statuses,
    commit: result.commit,
    sync: result.sync,
    warnings,
  };
}

/**
 * Runs a write in one volume under its lock and sync rules: the volume of
 * `options.changeId`, or the chosen or only volume. It writes documents and
 * key records, checks the Logbook, commits, and pushes; a failed check or
 * commit leaves the files as they were.
 */
export async function runVolumeWrite(
  ports: WritePorts,
  setting: SyncSetting,
  edit: (snapshot: Snapshot) => VolumeWritePlan | WritePlan | Promise<VolumeWritePlan | WritePlan>,
  options: WriteFlowOptions = {},
): Promise<VolumeWriteResult> {
  const initial = await loadSnapshot(ports);
  const volumeName =
    options.changeId === undefined
      ? (options.volume ?? (ports.volumes.length === 1 ? ports.volumes[0].name : undefined))
      : findChange(initial, options.changeId).volume;
  if (volumeName === undefined) throw new CommandError("a volume is required for this write", "usage");
  const volume = ports.volumes.find((candidate) => candidate.name === volumeName);
  if (!volume)
    throw new LogbookError("volume-not-found", `volume '${volumeName}' is not registered`, { volume: volumeName });
  const { unreachable = "warn" } = options;
  await requireRepository(volume);
  if (unreachable === "fail" && setting.type === "off" && (await volume.git.upstream()) !== null) {
    throw new CommandError(
      `syncing is off, but volume '${volume.name}' has a remote; this command must reach it so that other machines see it`,
      "refused",
    );
  }
  return withLock(volume, async () => {
    const scoped = { store: volume.store, git: volume.git, volume: volume.name, all: ports };
    const syncing = await syncs(volume.git, setting);
    const report = emptyReport();
    if (syncing) await pull(scoped, report, unreachable);

    const before = await loadSnapshot(ports);
    const plan = await edit(before);
    const changed = plan.files.filter((file) => file.text !== currentText(before, volume.name, file.path));
    const paths = changed.map((file) => file.path);
    let commit: string | null = null;
    if (changed.length > 0) {
      const dirty = await volume.git.isDirty(paths);
      if (dirty.length > 0) {
        const labels = dirty.map((path) => `${volume.name}:${path}`).join(", ");
        throw new CommandError(`uncommitted edits in ${labels}; commit or discard them first`, "refused");
      }
      const previous = paths.map((path) => ({ path, text: currentText(before, volume.name, path) }));
      const baseline = checkBaseline(before);
      await volume.store.writeDocuments(changed.filter((file) => !isKeyRecord(file.path)));
      try {
        for (const file of changed.filter((candidate) => isKeyRecord(candidate.path))) {
          await volume.store.writeKeyRecord(file.path.slice(0, -KEY_RECORD_FILE.length - 1), file.text);
        }
        const added = addedErrors(baseline, await loadSnapshot(ports));
        if (added.length > 0) {
          const message = [
            `logbook check fails after the write in volume '${volume.name}'; nothing was changed:`,
            ...added,
          ].join("\n");
          const change = "changeId" in plan ? { change_id: plan.changeId } : {};
          throw new LogbookError("invalid-document", message, { ...change, volume: volume.name, errors: added });
        }
        const committed = await volume.git.commit(paths, plan.message);
        if (committed.type === "failed")
          throw new CommandError(`cannot commit in volume '${volume.name}': ${committed.message}`, "external");
        commit = committed.commit;
      } catch (error) {
        await volume.store.restore(previous);
        throw error;
      }
    }
    if (syncing) {
      try {
        await push(scoped, report, unreachable, plan.verify);
      } catch (error) {
        if (commit === null) throw error;
        if (options.undoOnPushFailure !== undefined)
          await undoCommit(volume, commit, options.undoOnPushFailure.outcome, error);
        if (!(error instanceof LogbookError)) throw error;
        throw rewrap(error, `committed ${commit} in volume '${volume.name}' but did not push it: ${error.message}`);
      }
      if (commit !== null) commit = await volume.git.head();
    }

    return { volume: volume.name, paths, commit, sync: syncing ? report : null, after: await loadSnapshot(ports) };
  });
}

/** What `logbook check` found before a write: its errors, and the keys of its cross-volume references. */
type CheckBaseline = { errors: Set<string>; references: Set<string> };

function checkBaseline(snapshot: Snapshot): CheckBaseline {
  return {
    errors: new Set(checkLogbook(snapshot).errors),
    references: new Set(crossVolumeReferences(snapshot).map((reference) => reference.key)),
  };
}

/**
 * The errors of `logbook check` after a write that were not there before. A
 * cross-volume reference was there before when the same change named the
 * same change in the same place, even by another ID after a key change.
 */
function addedErrors(baseline: CheckBaseline, after: Snapshot): string[] {
  const kept = new Set(
    crossVolumeReferences(after)
      .filter((reference) => baseline.references.has(reference.key))
      .map((reference) => reference.error),
  );
  return checkLogbook(after).errors.filter((error) => !baseline.errors.has(error) && !kept.has(error));
}
