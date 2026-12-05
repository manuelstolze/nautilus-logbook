import { CommandError, KEY } from "../domain/change.ts";
import { KEY_RECORD_FILE, keyHolders, renderKeyRecord, requireFreeKey, type KeyRecord } from "../domain/key-record.ts";
import { keyRecordMessage } from "../domain/messages.ts";
import { folderKeys, nextChangeId, requireRepositoryId } from "../domain/records.ts";
import type { Snapshot } from "../domain/snapshot.ts";
import type { SyncReport, SyncSetting } from "./sync.ts";
import type { VolumePorts } from "./ports.ts";
import { loadSnapshot } from "./volume-set.ts";
import { selectRepositoryVolume } from "./volume-selection.ts";
import { runVolumeWrite } from "./write-flow.ts";

export type KeyAddOptions = { key: string; repository: string; volume?: string; reuse?: boolean };
export type KeyAddResult = {
  exitCode: 0;
  repository: string;
  volume: string;
  record: KeyRecord;
  /** The new commit, or null when nothing changed. */
  commit: string | null;
  sync: SyncReport | null;
};

/**
 * The key record for a repository that has none: one open key range of `key`,
 * from the lowest number of the repository's change folders, or from 1. A
 * former key of another repository, taken with `reuse`, starts after the
 * highest number ever used with it.
 */
function newRecord(snapshot: Snapshot, key: string, repository: string, volume: string, reuse: boolean): KeyRecord {
  const existing = snapshot.repositories.find(
    (folder) => folder.name === repository && (folder.keyRecord || folder.keyRecordError),
  );
  if (existing) {
    const current = existing.keyRecord === undefined ? "a malformed key record" : `key '${existing.keyRecord.key}'`;
    throw new CommandError(
      `repository '${repository}' already has a key record with ${current}; change its key with: logbook key change <KEY> --repo ${repository}`,
      "refused",
    );
  }
  requireFreeKey(snapshot, key, repository, reuse);
  const used = folderKeys(snapshot, repository, volume);
  const others = [...used.keys()].filter((usedKey) => usedKey !== key);
  if (others.length > 0) {
    throw new CommandError(
      `the change folders of repository '${repository}' use key ${others.map((other) => `'${other}'`).join(", ")}; record that key`,
      "refused",
    );
  }
  const former = keyHolders(snapshot, key, repository).former.length > 0;
  const first = used.get(key) ?? (former ? Number(nextChangeId(snapshot, key).slice(-4)) : 1);
  return { key, ranges: [{ key, first }] };
}

/** Records the key of a repository without a key record, creating its folder when needed; `reuse` takes a former key. */
export async function addKey(ports: VolumePorts, setting: SyncSetting, options: KeyAddOptions): Promise<KeyAddResult> {
  const { key, repository } = options;
  if (!KEY.test(key)) throw new CommandError(`invalid repository key: ${key} (expected <KEY>)`, "refused");
  requireRepositoryId(repository);
  const snapshot = await loadSnapshot(ports);
  const volume = selectRepositoryVolume(snapshot, ports.volumes, repository, options.volume);
  newRecord(snapshot, key, repository, volume.name, options.reuse === true);
  let record: KeyRecord | undefined;
  const result = await runVolumeWrite(
    ports,
    setting,
    (current) => {
      record = newRecord(current, key, repository, volume.name, options.reuse === true);
      return {
        files: [{ path: `${repository}/${KEY_RECORD_FILE}`, text: renderKeyRecord(record) }],
        message: keyRecordMessage(key, repository),
      };
    },
    { volume: volume.name },
  );
  return { exitCode: 0, repository, volume: result.volume, record: record!, commit: result.commit, sync: result.sync };
}
