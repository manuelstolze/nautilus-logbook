import { CommandError, documentFile, prerequisiteEntries } from "../domain/change.ts";
import { documentFields, splitDocument } from "../domain/document.ts";
import { rewritePrerequisites } from "../domain/edits.ts";
import { changeKey, KEY_RECORD_FILE, renderKeyRecord, type KeyRecord } from "../domain/key-record.ts";
import { keyChangeMessage, rewritePrerequisitesMessage } from "../domain/messages.ts";
import { changeIdsOf, changeTexts, requireRepositoryId } from "../domain/records.ts";
import type { Snapshot } from "../domain/snapshot.ts";
import type { VolumePorts } from "./ports.ts";
import type { SyncReport, SyncSetting } from "./sync.ts";
import { loadSnapshot } from "./volume-set.ts";
import { selectRepositoryVolume } from "./volume-selection.ts";
import { runVolumeWrite, type VolumeWritePlan } from "./write-flow.ts";

export type KeyChangeOptions = { key: string; repository: string; reuse?: boolean };
export type KeyChangeResult = {
  exitCode: 0;
  repository: string;
  volume: string;
  record: KeyRecord;
  /** The new commit of the key record, or null when nothing changed. */
  commit: string | null;
  sync: SyncReport | null;
  /** The changes whose prerequisites now name current IDs, by their current IDs. */
  rewritten: string[];
  /** The volumes whose prerequisites could not be rewritten, and why. Their old IDs still resolve. */
  warnings: string[];
};

/** Refuses a key change while a change of the repository is queued or claimed. */
function requireIdle(snapshot: Snapshot, repositoryId: string): void {
  for (const repository of snapshot.repositories.filter((folder) => folder.name === repositoryId)) {
    for (const change of repository.changes) {
      const ids = changeIdsOf(repository, change);
      const document = change.documents.spec;
      if (ids === null || document.type !== "text") continue;
      let fields: Record<string, string>;
      try {
        fields = documentFields(splitDocument(ids.current, document.text));
      } catch {
        continue;
      }
      const claimedBy = fields["claimed-by"];
      if (claimedBy !== undefined) {
        throw new CommandError(
          `cannot change the key of repository '${repositoryId}': ${ids.current} is claimed by ${claimedBy}`,
          "refused",
        );
      }
      if (fields.queued !== undefined) {
        throw new CommandError(
          `cannot change the key of repository '${repositoryId}': ${ids.current} is queued`,
          "refused",
        );
      }
    }
  }
}

/** Each former ID of the repository's changes, mapped to the change's current ID. */
function renamedIds(snapshot: Snapshot, repositoryId: string): Map<string, string> {
  const mapping = new Map<string, string>();
  for (const repository of snapshot.repositories.filter((folder) => folder.name === repositoryId)) {
    for (const change of repository.changes) {
      const ids = changeIdsOf(repository, change);
      for (const former of ids?.former ?? []) mapping.set(former, ids!.current);
    }
  }
  return mapping;
}

/** The changes in one volume whose prerequisites name an ID in `mapping`, by their current IDs. */
function dependents(snapshot: Snapshot, volume: string, mapping: ReadonlyMap<string, string>): string[] {
  const found: string[] = [];
  for (const repository of snapshot.repositories.filter((folder) => folder.volume === volume)) {
    for (const change of repository.changes) {
      const ids = changeIdsOf(repository, change);
      const document = change.documents.spec;
      if (ids === null || document.type !== "text") continue;
      let value: string | undefined;
      try {
        value = documentFields(splitDocument(ids.current, document.text)).prerequisites;
      } catch {
        continue;
      }
      if (prerequisiteEntries(value).some((id) => mapping.has(id))) found.push(ids.current);
    }
  }
  return found;
}

/** The rewritten prerequisites of the dependents in one volume, as one write. */
function rewritePlan(
  snapshot: Snapshot,
  volume: string,
  mapping: ReadonlyMap<string, string>,
  message: string,
  rewritten: string[],
): VolumeWritePlan {
  const files: VolumeWritePlan["files"] = [];
  rewritten.length = 0;
  for (const changeId of dependents(snapshot, volume, mapping)) {
    const { record, folder, texts } = changeTexts(snapshot, changeId);
    const updated = rewritePrerequisites(record.id, texts, mapping);
    if (updated.spec === undefined) continue;
    files.push({ path: documentFile(record.repository, folder, "spec"), text: updated.spec });
    rewritten.push(record.id);
  }
  return { files, message };
}

/**
 * Rewrites, in every registered volume, the prerequisites that name a former ID
 * of the repository's changes to the current ID: one commit per volume. A
 * volume that fails becomes a warning, and a commit it could not push is
 * removed; its old IDs still resolve.
 */
async function rewriteDependents(
  ports: VolumePorts,
  setting: SyncSetting,
  repositoryId: string,
  message: string,
): Promise<{ rewritten: string[]; warnings: string[] }> {
  const snapshot = await loadSnapshot(ports);
  const mapping = renamedIds(snapshot, repositoryId);
  const rewritten: string[] = [];
  const warnings: string[] = [];
  if (mapping.size === 0) return { rewritten, warnings };
  for (const volume of ports.volumes) {
    if (dependents(snapshot, volume.name, mapping).length === 0) continue;
    const changed: string[] = [];
    try {
      const result = await runVolumeWrite(
        ports,
        setting,
        (current) => rewritePlan(current, volume.name, renamedIds(current, repositoryId), message, changed),
        {
          volume: volume.name,
          undoOnPushFailure: { outcome: "the prerequisites keep their former IDs" },
        },
      );
      if (result.commit !== null) rewritten.push(...changed);
      warnings.push(...(result.sync?.warnings ?? []));
    } catch (error) {
      // A failure in one volume becomes a warning; the key change itself is already done.
      const reason = error instanceof Error ? error.message : String(error);
      warnings.push(`cannot rewrite the prerequisites in volume '${volume.name}': ${reason}`);
    }
  }
  return { rewritten: rewritten.sort(), warnings };
}

/** Changes a repository's current key. Its changes keep their numbers and folders; their IDs follow the new key. */
export async function changeRepositoryKey(
  ports: VolumePorts,
  setting: SyncSetting,
  options: KeyChangeOptions,
): Promise<KeyChangeResult> {
  const { key, repository } = options;
  requireRepositoryId(repository);
  const snapshot = await loadSnapshot(ports);
  requireIdle(snapshot, repository);
  changeKey(snapshot, repository, key, options);
  const volume = selectRepositoryVolume(snapshot, ports.volumes, repository);
  let record: KeyRecord | undefined;
  let oldKey = "";
  const result = await runVolumeWrite(
    ports,
    setting,
    (current) => {
      requireIdle(current, repository);
      oldKey = current.repositories.find((folder) => folder.name === repository && folder.keyRecord)!.keyRecord!.key;
      record = changeKey(current, repository, key, options);
      return {
        files: [{ path: `${repository}/${KEY_RECORD_FILE}`, text: renderKeyRecord(record) }],
        message: keyChangeMessage(oldKey, key, repository),
      };
    },
    { volume: volume.name },
  );
  const { rewritten, warnings } = await rewriteDependents(
    ports,
    setting,
    repository,
    rewritePrerequisitesMessage(oldKey, key),
  );
  return {
    exitCode: 0,
    repository,
    volume: result.volume,
    record: record!,
    commit: result.commit,
    sync: result.sync,
    rewritten,
    warnings,
  };
}
