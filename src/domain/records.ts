import {
  CHANGE_ID,
  CHANGE_NAME,
  changeLabel,
  CommandError,
  DOCUMENTS,
  documentLabel,
  KEY,
  NUMBER_PREFIX,
  prerequisiteEntries,
  REPOSITORY_ID,
  SLUG,
  type ChangeRecord,
  type DocumentKind,
  type DocumentStatus,
} from "./change.ts";
import { LogbookError } from "./errors.ts";
import { documentFrontmatter, type FrontmatterResult } from "./frontmatter.ts";
import { changeKeys, type KeyRecord } from "./key-record.ts";
import type { ChangeFolder, DocumentRead, RepositoryFolder, Snapshot } from "./snapshot.ts";

export type ListFilters = { repository?: string; status?: string; volume?: string };

function documentStatus(document: DocumentRead, frontmatter: FrontmatterResult): string {
  if (document.type === "missing") return "missing";
  if (frontmatter.values === null) return "invalid";
  return frontmatter.values.status ?? "invalid";
}

/** A change folder and the repository folder that holds it. */
export type ChangeLocation = { repository: RepositoryFolder; change: ChangeFolder };

/** The current and former change IDs of one change folder, or null when its name is not a change folder name. */
export type ChangeIds = { current: string; former: string[] };

function formatId(key: string, number: number): string {
  return `${key}-${String(number).padStart(4, "0")}`;
}

/**
 * The current and former IDs of a change folder, derived from its repository's
 * key ranges: the folder keeps the key it was created with, and the change
 * keeps its number under each key whose range holds it. Null for a folder
 * whose name is not a change folder name.
 */
export function changeIdsOf(repository: RepositoryFolder, change: ChangeFolder): ChangeIds | null {
  const match = CHANGE_NAME.exec(change.name);
  if (!match?.groups?.key || !match.groups.number) return null;
  const number = Number(match.groups.number);
  const keys = changeKeys(repository.keyRecord, match.groups.key, number);
  return { current: formatId(keys.current, number), former: keys.former.map((key) => formatId(key, number)) };
}

/** The current change ID of a change folder in a repository, from the key ranges. */
export function currentIdOf(repository: RepositoryFolder, folderKey: string, number: number): string {
  return formatId(changeKeys(repository.keyRecord, folderKey, number).current, number);
}

/** The former change IDs of a change folder in a repository, oldest first; empty without a key change. */
export function formerIdsOf(repository: RepositoryFolder, folderKey: string, number: number): string[] {
  return changeKeys(repository.keyRecord, folderKey, number).former.map((key) => formatId(key, number));
}

/** Every current and former change ID, with the change folders it names. An ID that names two folders is ambiguous. */
export type ChangeIndex = Map<string, ChangeLocation[]>;

/** Indexes the change folders of a snapshot by each of their current and former IDs. */
export function changeIndex(snapshot: Snapshot): ChangeIndex {
  const index: ChangeIndex = new Map();
  for (const repository of snapshot.repositories) {
    for (const change of repository.changes) {
      const ids = changeIdsOf(repository, change);
      if (ids === null) continue;
      for (const id of [ids.current, ...ids.former]) {
        const locations = index.get(id) ?? [];
        locations.push({ repository, change });
        index.set(id, locations);
      }
    }
  }
  return index;
}

/**
 * The one change folder that a current or former change ID names. Throws
 * `change-not-found` when none does, and refuses an ID that names more than one.
 */
export function resolveChangeId(snapshot: Snapshot, changeId: string, index: ChangeIndex = changeIndex(snapshot)): ChangeLocation {
  requireChangeId(changeId);
  const matches = index.get(changeId) ?? [];
  if (matches.length === 0) throw new LogbookError("change-not-found", `change not found: ${changeId}`, { change_id: changeId });
  if (matches.length > 1) {
    const paths = matches.map(({ repository, change }) => `${repository.volume}:${changeLabel(repository.name, change.name)}`);
    throw new CommandError(`change ID '${changeId}' is used by more than one change folder: ${paths.join(", ")}`, "refused");
  }
  return matches[0];
}

/**
 * The current ID of the one change that a current or former change ID names,
 * or the ID unchanged when it names no change or more than one, so that
 * `check` reports it.
 */
export function currentChangeId(snapshot: Snapshot, changeId: string, index: ChangeIndex = changeIndex(snapshot)): string {
  const matches = index.get(changeId) ?? [];
  if (matches.length !== 1) return changeId;
  return changeIdsOf(matches[0].repository, matches[0].change)!.current;
}

/** The specification status of a current or former change ID, or null when no change, or more than one, has it. */
function specificationStatus(index: ChangeIndex, changeId: string): string | null {
  const matches = index.get(changeId) ?? [];
  if (matches.length !== 1) return null;
  const { repository, change } = matches[0];
  const document = change.documents.spec;
  return documentStatus(document, documentFrontmatter(documentLabel(repository.name, change.name, "spec"), document));
}

/**
 * The record of one change folder. Document paths are relative to its volume;
 * `id` and `key` follow the repository's current key, and `path` keeps the
 * folder's own name.
 */
export function changeRecord(
  snapshot: Snapshot,
  repository: RepositoryFolder,
  change: ChangeFolder,
  index: ChangeIndex = changeIndex(snapshot),
): ChangeRecord {
  const repositoryName = repository.name;
  const match = CHANGE_NAME.exec(change.name);
  const ids = changeIdsOf(repository, change);
  if (!match?.groups?.key || !match.groups.number || !match.groups.slug || ids === null) {
    throw new Error(`invalid change folder name: ${repository.volume}:${changeLabel(repositoryName, change.name)}`);
  }
  const documents = {} as Record<DocumentKind, DocumentStatus>;
  let spec: FrontmatterResult = { values: null, errors: [] };
  for (const document of DOCUMENTS) {
    const path = documentLabel(repositoryName, change.name, document);
    const frontmatter = documentFrontmatter(path, change.documents[document]);
    if (document === "spec") spec = frontmatter;
    documents[document] = { status: documentStatus(change.documents[document], frontmatter), path };
  }
  const number = match.groups.number;
  return {
    id: ids.current,
    former_ids: ids.former,
    volume: repository.volume,
    key: ids.current.slice(0, ids.current.lastIndexOf("-")),
    ticket: spec.values?.ticket ?? null,
    remote: spec.values?.remote ?? null,
    branch: spec.values?.branch ?? null,
    merge_request: spec.values?.["merge-request"] ?? null,
    merge_request_status: spec.values?.["merge-request-status"] ?? null,
    harness_type: spec.values?.["harness-type"] ?? null,
    harness_model: spec.values?.["harness-model"] ?? null,
    review_request: spec.values?.["review-request"] === "yes",
    prerequisites: prerequisiteEntries(spec.values?.prerequisites).map((id) => ({ id, status: specificationStatus(index, id) })),
    queued: spec.values?.queued === "yes",
    claimed_by: spec.values?.["claimed-by"] ?? null,
    target_machine: spec.values?.["target-machine"] ?? null,
    repository: repositoryName,
    number,
    slug: match.groups.slug,
    path: changeLabel(repositoryName, change.name),
    documents,
  };
}

/** Lists changes across volumes, optionally filtered by repository, status, or volume. */
export function listChanges(snapshot: Snapshot, filters: ListFilters = {}): ChangeRecord[] {
  const results: ChangeRecord[] = [];
  const index = changeIndex(snapshot);
  for (const repository of snapshot.repositories) {
    if (filters.repository && repository.name !== filters.repository) continue;
    if (filters.volume && repository.volume !== filters.volume) continue;
    for (const change of repository.changes) {
      if (!CHANGE_NAME.test(change.name)) continue;
      const record = changeRecord(snapshot, repository, change, index);
      const statuses = new Set(Object.values(record.documents).map((document) => document.status));
      if (filters.status && !statuses.has(filters.status)) continue;
      results.push(record);
    }
  }
  return results;
}

/** Throws a CommandError unless `changeId` has the form `<KEY>-<NNNN>`. */
export function requireChangeId(changeId: string): void {
  if (!CHANGE_ID.test(changeId)) throw new CommandError("expected <KEY>-<NNNN>", "usage");
}

/** The record of the one change with this current or former change ID. */
export function findChange(snapshot: Snapshot, changeId: string): ChangeRecord {
  const index = changeIndex(snapshot);
  const { repository, change } = resolveChangeId(snapshot, changeId, index);
  return changeRecord(snapshot, repository, change, index);
}

/** The texts of a change's documents, with its record and folder name. */
export function changeTexts(
  snapshot: Snapshot,
  changeId: string,
): { record: ChangeRecord; folder: string; texts: Record<DocumentKind, string | null> } {
  const record = findChange(snapshot, changeId);
  const folder = record.path.slice(record.repository.length + 1);
  const repository = snapshot.repositories.find(
    (candidate) => candidate.name === record.repository && candidate.volume === record.volume,
  )!;
  const change = repository.changes.find((candidate) => candidate.name === folder)!;
  const texts = {} as Record<DocumentKind, string | null>;
  for (const kind of DOCUMENTS) {
    const document = change.documents[kind];
    if (document.type === "unreadable") {
      throw new CommandError(`cannot read ${record.volume}:${documentLabel(record.repository, folder, kind)}: ${document.error}`, "external");
    }
    texts[kind] = document.type === "text" ? document.text : null;
  }
  return { record, folder, texts };
}

/** Throws a CommandError unless `key` is a valid repository key. */
export function requireKey(key: string): void {
  if (!KEY.test(key)) throw new CommandError(`invalid repository key: ${key} (expected <KEY>)`, "usage");
}

/** A repository's place, `<volume>:<repository-id>`, as messages name it. */
function place(repository: RepositoryFolder): string {
  return `${repository.volume}:${repository.name}`;
}

/** The numbers of the change folders that use this key in one repository folder. */
function folderNumbers(repository: RepositoryFolder, key: string): number[] {
  return repository.changes.flatMap((change) => {
    const match = NUMBER_PREFIX.exec(change.name);
    return match?.[1] === key ? [Number(match[2])] : [];
  });
}

/**
 * The numbers of the changes in one repository folder that have an ID with this
 * key, current or former: a frozen folder counts for every key its number had.
 */
function usedNumbers(repository: RepositoryFolder, key: string): number[] {
  return repository.changes.flatMap((change) => {
    const match = NUMBER_PREFIX.exec(change.name);
    if (!match) return [];
    const number = Number(match[2]);
    const keys = changeKeys(repository.keyRecord, match[1], number);
    return [match[1], keys.current, ...keys.former].includes(key) ? [number] : [];
  });
}

/** Whether any key record holds this key in one of its key ranges. */
function keyIsRecorded(snapshot: Snapshot, key: string): boolean {
  return snapshot.repositories.some((repository) => repository.keyRecord?.ranges.some((range) => range.key === key));
}

/**
 * The next change ID for a repository key: the highest number used with the key
 * plus 1, across every repository's key ranges and the current and former IDs
 * of every change. Gaps stay
 * free. With a repository, that repository's key record must hold the key as
 * its current key; without one, some key record must hold it.
 */
export function nextChangeId(snapshot: Snapshot, key: string, repositoryId?: string): string {
  requireKey(key);
  if (repositoryId !== undefined) requireRecordedKey(snapshot, key, repositoryId);
  else if (!keyIsRecorded(snapshot, key)) {
    throw new CommandError(`no key record holds key '${key}'; record it first with: logbook key add ${key} --repo <repository-id>`, "refused");
  }
  let number = 1;
  for (const repository of snapshot.repositories) {
    for (const used of usedNumbers(repository, key)) number = Math.max(number, used + 1);
    for (const range of repository.keyRecord?.ranges ?? []) {
      if (range.key !== key) continue;
      number = Math.max(number, range.last === undefined ? range.first : range.last + 1);
    }
  }
  return `${key}-${String(number).padStart(4, "0")}`;
}

/**
 * The key record of a repository whose current key is `key`. Refuses a
 * repository without a key record, naming `logbook key add`, a malformed one,
 * and a key that differs from the repository's current key.
 */
export function requireRecordedKey(snapshot: Snapshot, key: string, repositoryId: string): KeyRecord {
  const folders = snapshot.repositories.filter((repository) => repository.name === repositoryId);
  const broken = folders.find((repository) => repository.keyRecordError !== undefined);
  if (broken) {
    throw new CommandError(`the key record of ${place(broken)} is malformed: ${broken.keyRecordError}`, "refused");
  }
  const recorded = folders.find((repository) => repository.keyRecord !== undefined);
  if (!recorded?.keyRecord) {
    throw new CommandError(
      `repository '${repositoryId}' has no key record; record its key first with: logbook key add <KEY> --repo ${repositoryId}`,
      "refused",
    );
  }
  if (recorded.keyRecord.key !== key) {
    throw new CommandError(`repository '${repositoryId}' uses key '${recorded.keyRecord.key}', not '${key}'`, "refused");
  }
  return recorded.keyRecord;
}

/**
 * The repositories other than `repositoryId`, as `<volume>:<repository-id>`,
 * whose key record holds `key` in a key range or whose change folders use it.
 */
export function keyConflicts(snapshot: Snapshot, key: string, repositoryId: string): string[] {
  return snapshot.repositories
    .filter((repository) => repository.name !== repositoryId)
    .filter((repository) =>
      repository.keyRecord?.ranges.some((range) => range.key === key) || folderNumbers(repository, key).length > 0)
    .map(place);
}

/** The keys that the change folders of a repository use, sorted, and the lowest number of each. */
export function folderKeys(snapshot: Snapshot, repositoryId: string, volume: string): Map<string, number> {
  const keys = new Map<string, number>();
  const repository = snapshot.repositories.find((candidate) => candidate.name === repositoryId && candidate.volume === volume);
  for (const change of repository?.changes ?? []) {
    const match = NUMBER_PREFIX.exec(change.name);
    if (!match) continue;
    const number = Number(match[2]);
    keys.set(match[1], Math.min(keys.get(match[1]) ?? number, number));
  }
  return new Map([...keys].sort(([left], [right]) => (left < right ? -1 : 1)));
}

export function requireRepositoryId(repository: string): void {
  if (!REPOSITORY_ID.test(repository)) {
    throw new CommandError(`invalid repository ID: ${repository} (expected lowercase kebab-case)`, "usage");
  }
}

export function requireSlug(slug: string): void {
  if (!SLUG.test(slug)) throw new CommandError(`invalid slug: ${slug} (expected lowercase kebab-case)`, "usage");
}

/** The path of a change folder, relative to its volume. */
export function changePath(repository: string, changeId: string, slug: string): string {
  return changeLabel(repository, `${changeId}-${slug}`);
}
