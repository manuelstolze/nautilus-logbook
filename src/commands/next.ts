import { changePath, nextChangeId, requireKey, requireRepositoryId, requireSlug } from "../domain/records.ts";
import type { ChangeStore } from "./ports.ts";

export type NextOptions = { key: string; repository?: string; slug?: string };
/** The next free change ID, and with a repository and slug also the change folder path. */
export type NextResult = { exitCode: 0; key: string; next: string; path?: string };

/** Finds the next free change ID for a repository key. It creates nothing. */
export async function next({ store }: { store: ChangeStore }, options: NextOptions): Promise<NextResult> {
  const { key, repository, slug } = options;
  if (repository === undefined || slug === undefined) {
    requireKey(key);
    return { exitCode: 0, key, next: nextChangeId(await store.load(), key) };
  }
  requireRepositoryId(repository);
  requireSlug(slug);
  requireKey(key);
  const changeId = nextChangeId(await store.load(), key);
  return { exitCode: 0, key, next: changeId, path: changePath(repository, changeId, slug) };
}
