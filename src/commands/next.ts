import { CommandError } from "../domain/change.ts";
import { LogbookError } from "../domain/errors.ts";
import { changePath, nextChangeId, requireRepositoryId, requireRepositoryKey, requireSlug } from "../domain/records.ts";
import type { VolumePorts } from "./ports.ts";
import { loadSnapshot } from "./volume-set.ts";
import { selectRepositoryVolume } from "./volume-selection.ts";

export type NextOptions = { key: string; repository?: string; slug?: string; volume?: string };
/** The next free change ID, and with a repository and slug also its volume-relative folder path. */
export type NextResult = { exitCode: 0; key: string; next: string; volume?: string; path?: string };

/** Finds the next free change ID across all volumes. It creates nothing. */
export async function next(ports: VolumePorts, options: NextOptions): Promise<NextResult> {
  const { key, repository, slug, volume: requestedVolume } = options;
  if ((repository === undefined) !== (slug === undefined)) {
    throw new CommandError("next needs both --repo and --slug, or neither", "usage");
  }
  if (repository !== undefined) requireRepositoryId(repository);
  if (slug !== undefined) requireSlug(slug);
  const snapshot = await loadSnapshot(ports);
  const changeId = nextChangeId(snapshot, key);
  if (repository === undefined || slug === undefined) {
    if (requestedVolume !== undefined && !ports.volumes.some(({ name }) => name === requestedVolume)) {
      throw new LogbookError("volume-not-found", `unknown volume '${requestedVolume}'`, { volume: requestedVolume });
    }
    return { exitCode: 0, key, next: changeId, ...(requestedVolume === undefined ? {} : { volume: requestedVolume }) };
  }
  const selected = selectRepositoryVolume(snapshot, ports.volumes, repository, requestedVolume);
  requireRepositoryKey(snapshot, key, repository);
  return {
    exitCode: 0,
    key,
    next: changeId,
    volume: selected.name,
    path: changePath(repository, changeId, slug),
  };
}
