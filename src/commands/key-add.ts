import { CommandError, KEY } from "../domain/change.ts";
import { KEY_RECORD_FILE, renderKeyRecord, type KeyRecord } from "../domain/key-record.ts";
import { keyRecordMessage } from "../domain/messages.ts";
import { folderKeys, keyConflicts, requireRepositoryId } from "../domain/records.ts";
import type { Snapshot } from "../domain/snapshot.ts";
import type { SyncReport, SyncSetting } from "./sync.ts";
import type { VolumePorts } from "./ports.ts";
import { loadSnapshot } from "./volume-set.ts";
import { selectRepositoryVolume } from "./volume-selection.ts";
import { runVolumeWrite } from "./write-flow.ts";

export type KeyAddOptions = { key: string; repository: string; volume?: string };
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
 * from the lowest number of the repository's change folders, or from 1.
 */
function newRecord(snapshot: Snapshot, key: string, repository: string, volume: string): KeyRecord {
  const existing = snapshot.repositories.find((folder) => folder.name === repository && (folder.keyRecord || folder.keyRecordError));
  if (existing) {
    const current = existing.keyRecord === undefined ? "a malformed key record" : `key '${existing.keyRecord.key}'`;
    throw new CommandError(`repository '${repository}' already has a key record with ${current}; changing a key is not supported`, "refused");
  }
  const holders = keyConflicts(snapshot, key, repository);
  if (holders.length > 0) throw new CommandError(`repository key '${key}' is already held by ${holders.join(", ")}`, "refused");
  const used = folderKeys(snapshot, repository, volume);
  const others = [...used.keys()].filter((usedKey) => usedKey !== key);
  if (others.length > 0) {
    throw new CommandError(`the change folders of repository '${repository}' use key ${others.map((other) => `'${other}'`).join(", ")}; record that key`, "refused");
  }
  return { key, ranges: [{ key, first: used.get(key) ?? 1 }] };
}

/** Records the key of a repository without a key record, creating its folder when needed. */
export async function addKey(ports: VolumePorts, setting: SyncSetting, options: KeyAddOptions): Promise<KeyAddResult> {
  const { key, repository } = options;
  if (!KEY.test(key)) throw new CommandError(`invalid repository key: ${key} (expected <KEY>)`, "refused");
  requireRepositoryId(repository);
  const snapshot = await loadSnapshot(ports);
  const volume = selectRepositoryVolume(snapshot, ports.volumes, repository, options.volume);
  newRecord(snapshot, key, repository, volume.name);
  let record: KeyRecord | undefined;
  const result = await runVolumeWrite(
    ports,
    setting,
    (current) => {
      record = newRecord(current, key, repository, volume.name);
      return { files: [{ path: `${repository}/${KEY_RECORD_FILE}`, text: renderKeyRecord(record) }], message: keyRecordMessage(key, repository) };
    },
    { volume: volume.name },
  );
  return { exitCode: 0, repository, volume: result.volume, record: record!, commit: result.commit, sync: result.sync };
}
