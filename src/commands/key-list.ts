import { LogbookError } from "../domain/errors.ts";
import type { KeyRange } from "../domain/key-record.ts";
import type { VolumePorts } from "./ports.ts";
import { loadSnapshot } from "./volume-set.ts";

export type KeyListFilters = { repository?: string | undefined; volume?: string | undefined };
export type KeyListEntry = { repository: string; volume: string; key: string; ranges: KeyRange[] };
export type KeyListResult = { exitCode: 0; records: KeyListEntry[] };

/** Lists the valid key records across volumes, optionally of one repository or volume. */
export async function listKeys(ports: VolumePorts, filters: KeyListFilters = {}): Promise<KeyListResult> {
  const snapshot = await loadSnapshot(ports);
  if (filters.volume && !snapshot.volumes.some((volume) => volume.name === filters.volume)) {
    throw new LogbookError("volume-not-found", `unknown volume '${filters.volume}'`, { volume: filters.volume });
  }
  const records: KeyListEntry[] = [];
  for (const repository of snapshot.repositories) {
    if (filters.repository && repository.name !== filters.repository) continue;
    if (filters.volume && repository.volume !== filters.volume) continue;
    if (repository.keyRecord === undefined) continue;
    const { key, ranges } = repository.keyRecord;
    records.push({ repository: repository.name, volume: repository.volume, key, ranges });
  }
  return { exitCode: 0, records };
}
