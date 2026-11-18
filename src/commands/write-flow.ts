import { CHANGES_DIR, CommandError, documentFile, DOCUMENTS, type DocumentKind } from "../domain/change.ts";
import type { NewTexts } from "../domain/edits.ts";
import { findChange } from "../domain/records.ts";
import type { Snapshot } from "../domain/snapshot.ts";
import { checkLogbook, SETUP_HINT } from "../domain/validation.ts";
import type { ChangeStore, ChangesGit } from "./ports.ts";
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

export type WritePorts = { store: ChangeStore; git: ChangesGit };
/** What a write command changes: the new texts of documents by their paths relative to `changes/`, and the commit message. */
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
  /**
   * How the pull and push treat a remote that cannot be reached. With `fail`,
   * the write also refuses when syncing is off and there is an upstream.
   */
  unreachable?: Unreachable;
  /**
   * When set, any error after the commit removes the commit, which sets its
   * documents back as well, and the error starts with `outcome`, for example
   * `no claim was made`.
   */
  undoOnPushFailure?: { outcome: string };
};

/** The files of an edit's new texts in a change folder. */
export function documentFiles(repository: string, folder: string, texts: NewTexts): WritePlan["files"] {
  return DOCUMENTS.filter((kind) => texts[kind] !== undefined).map((kind) => ({
    path: documentFile(repository, folder, kind),
    text: texts[kind]!,
  }));
}

function currentText(snapshot: Snapshot, path: string): string | null {
  const [repository, folder, file] = path.split("/");
  const kind = file.replace(/\.md$/, "") as DocumentKind;
  const document = snapshot.repositories
    .find((candidate) => candidate.name === repository)
    ?.changes.find((change) => change.name === folder)?.documents[kind];
  return document?.type === "text" ? document.text : null;
}

/** Throws a CommandError with the setup hint unless `changes/` is a Git repository. */
export async function requireRepository(git: ChangesGit): Promise<void> {
  if (!(await git.isRepository())) throw new CommandError(`${CHANGES_DIR}/ is not a Git repository. ${SETUP_HINT}`);
}

/** Takes the lock on `changes/`, runs `work`, and releases the lock in every case. */
export async function withLock<T>(git: ChangesGit, work: () => Promise<T>): Promise<T> {
  const lock = await git.lock(LOCK_TIMEOUT_SECONDS);
  if (lock.type === "locked") {
    throw new CommandError(`another logbook command holds the lock ${lock.lock}; waited ${LOCK_TIMEOUT_SECONDS} seconds`);
  }
  try {
    return await work();
  } finally {
    await lock.release();
  }
}

/**
 * Removes a commit that was not pushed. The Git port sets its documents back
 * to the commit before it, also when a rebase moved the commit. Always throws:
 * the push error after `outcome`, or why the commit could not be removed, in
 * which case the commit and its documents stay as they are.
 */
async function undoCommit(git: ChangesGit, commit: string, outcome: string, error: unknown): Promise<never> {
  const reason = error instanceof Error ? error.message : String(error);
  const undone = await git.undoLastCommit();
  if (undone.type !== "ok") {
    const why = undone.type === "failed" || undone.type === "unreachable" ? undone.message : undone.type;
    throw new CommandError(`the push failed (${reason}), and commit ${commit} in ${CHANGES_DIR}/ could not be removed: ${why}`);
  }
  const message = `${outcome}: ${reason}`;
  if (error instanceof CommandError) throw new CommandError(message);
  throw new Error(message);
}

/**
 * The shared flow of the write commands: require a Git repository, take the
 * lock, pull, apply the edit, refuse documents with uncommitted edits, write,
 * check, restore on errors, commit only the touched documents, and push.
 */
export async function runWrite(
  ports: WritePorts,
  setting: SyncSetting,
  edit: (snapshot: Snapshot) => WritePlan | Promise<WritePlan>,
  options: WriteFlowOptions = {},
): Promise<WriteResult> {
  const { store, git } = ports;
  const unreachable = options.unreachable ?? "warn";
  await requireRepository(git);
  if (unreachable === "fail" && setting.type === "off" && (await git.upstream()) !== null) {
    throw new CommandError(`syncing is off, but ${CHANGES_DIR}/ has a remote; this command must reach it so that other machines see it`);
  }
  return withLock(git, async () => {
    const syncing = await syncs(git, setting);
    const report = emptyReport();
    if (syncing) await pull(ports, report, unreachable);

    const before = await store.load();
    const plan = await edit(before);
    const changed = plan.files.filter((file) => file.text !== currentText(before, file.path));
    const paths = changed.map((file) => file.path);
    let commit: string | null = null;
    if (changed.length > 0) {
      const dirty = await git.isDirty(paths);
      if (dirty.length > 0) {
        const labels = dirty.map((path) => `${CHANGES_DIR}/${path}`).join(", ");
        throw new CommandError(`uncommitted edits in ${labels}; commit or discard them first`);
      }
      const previous = paths.map((path) => ({ path, text: currentText(before, path) }));
      const errorsBefore = checkLogbook(before).errors;
      await store.writeDocuments(changed);
      try {
        const added = checkLogbook(await store.load()).errors.filter((error) => !errorsBefore.includes(error));
        if (added.length > 0) throw new CommandError(["logbook check fails after the write; nothing was changed:", ...added].join("\n"));
        const committed = await git.commit(paths, plan.message);
        if (committed.type === "failed") throw new CommandError(`cannot commit in ${CHANGES_DIR}/: ${committed.message}`);
        commit = committed.commit;
      } catch (error) {
        await store.restore(previous);
        throw error;
      }
    }
    if (syncing) {
      try {
        await push(ports, report, unreachable, plan.verify);
      } catch (error) {
        if (commit === null) throw error;
        if (options.undoOnPushFailure !== undefined) await undoCommit(git, commit, options.undoOnPushFailure.outcome, error);
        if (!(error instanceof CommandError)) throw error;
        throw new CommandError(`committed ${commit} in ${CHANGES_DIR}/ but did not push it: ${error.message}`);
      }
      // A rebase after a rejected push gives the new commit another ID.
      if (commit !== null) commit = await git.head();
    }

    const record = findChange(await store.load(), plan.changeId);
    const statuses: Partial<Record<DocumentKind, string>> = {};
    for (const kind of DOCUMENTS) {
      if (record.documents[kind].status !== "missing") statuses[kind] = record.documents[kind].status;
    }
    const documents = DOCUMENTS.filter((kind) => paths.some((path) => path.endsWith(`/${kind}.md`)));
    return { exitCode: 0, changeId: plan.changeId, documents, statuses, commit, sync: syncing ? report : null };
  });
}
