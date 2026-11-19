import { CommandError, documentFile, DOCUMENTS, type DocumentKind } from "../domain/change.ts";
import { LogbookError, rewrap } from "../domain/errors.ts";
import type { NewTexts } from "../domain/edits.ts";
import { findChange } from "../domain/records.ts";
import type { Snapshot } from "../domain/snapshot.ts";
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
/** What a write command changes: document texts relative to one volume and a commit message. */
export type WritePlan = {
  changeId: string;
  files: Array<{ path: string; text: string }>;
  message: string;
  /** Checks the edit's rules again when a rejected push rebased the new commit onto other commits. */
  verify?: RebaseCheck;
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

function currentText(snapshot: Snapshot, volume: string, path: string): string | null {
  const [repository, folder, file] = path.split("/");
  const kind = file.replace(/\.md$/, "") as DocumentKind;
  const document = snapshot.repositories
    .find((candidate) => candidate.volume === volume && candidate.name === repository)
    ?.changes.find((change) => change.name === folder)?.documents[kind];
  return document?.type === "text" ? document.text : null;
}

/** Throws a CommandError unless this named volume is a Git repository. */
export async function requireRepository(volume: Volume): Promise<void> {
  if (!(await volume.git.isRepository())) throw new CommandError(`volume '${volume.name}' is not a Git repository`, "external");
}

/** Takes this volume's lock, runs `work`, and releases it in every case. */
export async function withLock<T>(volume: Volume, work: () => Promise<T>): Promise<T> {
  const lock = await volume.git.lock(LOCK_TIMEOUT_SECONDS);
  if (lock.type === "locked") {
    throw new CommandError(`another logbook command holds the lock for volume '${volume.name}'; waited ${LOCK_TIMEOUT_SECONDS} seconds`, "refused");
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
    throw new CommandError(`the push failed (${reason}), and commit ${commit} in volume '${volume.name}' could not be removed: ${why}`, "external");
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
  const initial = await loadSnapshot(ports);
  const volumeName = options.changeId === undefined
    ? options.volume ?? (ports.volumes.length === 1 ? ports.volumes[0].name : undefined)
    : findChange(initial, options.changeId).volume;
  if (volumeName === undefined) throw new CommandError("a volume is required for this write", "usage");
  const volume = ports.volumes.find((candidate) => candidate.name === volumeName);
  if (!volume) throw new LogbookError("volume-not-found", `volume '${volumeName}' is not registered`, { volume: volumeName });
  const { unreachable = "warn" } = options;
  await requireRepository(volume);
  if (unreachable === "fail" && setting.type === "off" && (await volume.git.upstream()) !== null) {
    throw new CommandError(`syncing is off, but volume '${volume.name}' has a remote; this command must reach it so that other machines see it`, "refused");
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
      const errorsBefore = checkLogbook(before).errors;
      await volume.store.writeDocuments(changed);
      try {
        const added = checkLogbook(await loadSnapshot(ports)).errors.filter((error) => !errorsBefore.includes(error));
        if (added.length > 0) {
          const message = [`logbook check fails after the write in volume '${volume.name}'; nothing was changed:`, ...added].join("\n");
          throw new LogbookError("invalid-document", message, { change_id: plan.changeId, volume: volume.name, errors: added });
        }
        const committed = await volume.git.commit(paths, plan.message);
        if (committed.type === "failed") throw new CommandError(`cannot commit in volume '${volume.name}': ${committed.message}`, "external");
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
        if (options.undoOnPushFailure !== undefined) await undoCommit(volume, commit, options.undoOnPushFailure.outcome, error);
        if (!(error instanceof LogbookError)) throw error;
        throw rewrap(error, `committed ${commit} in volume '${volume.name}' but did not push it: ${error.message}`);
      }
      if (commit !== null) commit = await volume.git.head();
    }

    const record = findChange(await loadSnapshot(ports), plan.changeId);
    const statuses: Partial<Record<DocumentKind, string>> = {};
    for (const kind of DOCUMENTS) {
      if (record.documents[kind].status !== "missing") statuses[kind] = record.documents[kind].status;
    }
    const documents = DOCUMENTS.filter((kind) => paths.some((path) => path.endsWith(`/${kind}.md`)));
    return { exitCode: 0, changeId: plan.changeId, volume: volume.name, documents, statuses, commit, sync: syncing ? report : null };
  });
}
