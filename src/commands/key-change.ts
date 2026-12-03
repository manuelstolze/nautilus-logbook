import { CommandError } from "../domain/change.ts";
import { documentFields, splitDocument } from "../domain/document.ts";
import { changeKey, KEY_RECORD_FILE, renderKeyRecord, type KeyRecord } from "../domain/key-record.ts";
import { keyChangeMessage } from "../domain/messages.ts";
import { changeIdsOf, requireRepositoryId } from "../domain/records.ts";
import type { Snapshot } from "../domain/snapshot.ts";
import type { VolumePorts } from "./ports.ts";
import type { SyncReport, SyncSetting } from "./sync.ts";
import { loadSnapshot } from "./volume-set.ts";
import { selectRepositoryVolume } from "./volume-selection.ts";
import { runVolumeWrite } from "./write-flow.ts";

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
        throw new CommandError(`cannot change the key of repository '${repositoryId}': ${ids.current} is claimed by ${claimedBy}`, "refused");
      }
      if (fields.queued !== undefined) {
        throw new CommandError(`cannot change the key of repository '${repositoryId}': ${ids.current} is queued`, "refused");
      }
    }
  }
}

/** Changes a repository's current key. Its changes keep their numbers and folders; their IDs follow the new key. */
export async function changeRepositoryKey(ports: VolumePorts, setting: SyncSetting, options: KeyChangeOptions): Promise<KeyChangeResult> {
  const { key, repository } = options;
  requireRepositoryId(repository);
  const snapshot = await loadSnapshot(ports);
  requireIdle(snapshot, repository);
  changeKey(snapshot, repository, key, options);
  const volume = selectRepositoryVolume(snapshot, ports.volumes, repository);
  let record: KeyRecord | undefined;
  const result = await runVolumeWrite(
    ports,
    setting,
    (current) => {
      requireIdle(current, repository);
      const before = current.repositories.find((folder) => folder.name === repository && folder.keyRecord)!.keyRecord!;
      record = changeKey(current, repository, key, options);
      return {
        files: [{ path: `${repository}/${KEY_RECORD_FILE}`, text: renderKeyRecord(record) }],
        message: keyChangeMessage(before.key, key, repository),
      };
    },
    { volume: volume.name },
  );
  return { exitCode: 0, repository, volume: result.volume, record: record!, commit: result.commit, sync: result.sync, rewritten: [], warnings: [] };
}
