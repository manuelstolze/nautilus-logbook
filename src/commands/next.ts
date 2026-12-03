import { CommandError } from "../domain/change.ts";
import { LogbookError } from "../domain/errors.ts";
import { changePath, nextChangeId, requireKey, requireRepositoryId, requireSlug } from "../domain/records.ts";
import type { VolumePorts } from "./ports.ts";
import { loadSnapshot } from "./volume-set.ts";
import { selectRepositoryVolume } from "./volume-selection.ts";

export type NextOptions = { key: string; repository?: string; slug?: string; volume?: string };
/** The next change ID of a recorded key, and with a repository and slug also its volume-relative folder path. */
export type NextResult = { exitCode: 0; key: string; next: string; volume?: string; path?: string };

/** Finds the next change ID of a key across all volumes: the highest number used plus 1. It creates nothing. */
export async function next(ports: VolumePorts, options: NextOptions): Promise<NextResult> {
  const { key, repository, slug, volume: requestedVolume } = options;
  if ((repository === undefined) !== (slug === undefined)) {
    throw new CommandError("next needs both --repo and --slug, or neither", "usage");
  }
  if (repository !== undefined) requireRepositoryId(repository);
  if (slug !== undefined) requireSlug(slug);
  requireKey(key);
  const snapshot = await loadSnapshot(ports);
  if (repository === undefined || slug === undefined) {
    const changeId = nextChangeId(snapshot, key);
    if (requestedVolume !== undefined && !ports.volumes.some(({ name }) => name === requestedVolume)) {
      throw new LogbookError("volume-not-found", `unknown volume '${requestedVolume}'`, { volume: requestedVolume });
    }
    return { exitCode: 0, key, next: changeId, ...(requestedVolume === undefined ? {} : { volume: requestedVolume }) };
  }
  const selected = selectRepositoryVolume(snapshot, ports.volumes, repository, requestedVolume);
  const changeId = nextChangeId(snapshot, key, repository);
  return {
    exitCode: 0,
    key,
    next: changeId,
    volume: selected.name,
    path: changePath(repository, changeId, slug),
  };
}
