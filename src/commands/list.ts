import type { ChangeRecord } from "../domain/change.ts";
import { listChanges, type ListFilters } from "../domain/records.ts";
import { LogbookError } from "../domain/errors.ts";
import type { VolumePorts } from "./ports.ts";
import { loadSnapshot } from "./volume-set.ts";

export type ListResult = { exitCode: 0; records: ChangeRecord[] };

/** Lists changes across volumes, optionally filtered by repository, status, or volume. */
export async function list(ports: VolumePorts, filters: ListFilters = {}): Promise<ListResult> {
  const snapshot = await loadSnapshot(ports);
  if (filters.volume && !snapshot.volumes.some((volume) => volume.name === filters.volume)) {
    throw new LogbookError("volume-not-found", `unknown volume '${filters.volume}'`, { volume: filters.volume });
  }
  return { exitCode: 0, records: listChanges(snapshot, filters) };
}
