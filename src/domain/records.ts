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
import type { KeyRecord } from "./key-record.ts";
import type { ChangeFolder, DocumentRead, RepositoryFolder, Snapshot } from "./snapshot.ts";

export type ListFilters = { repository?: string; status?: string; volume?: string };

function documentStatus(document: DocumentRead, frontmatter: FrontmatterResult): string {
  if (document.type === "missing") return "missing";
  if (frontmatter.values === null) return "invalid";
  return frontmatter.values.status ?? "invalid";
}

/** The specification status of a change ID, or null when no change has it. */
function specificationStatus(snapshot: Snapshot, changeId: string): string | null {
  for (const repository of snapshot.repositories) {
    for (const change of repository.changes) {
      if (!change.name.startsWith(`${changeId}-`) || !CHANGE_NAME.test(change.name)) continue;
      const document = change.documents.spec;
      return documentStatus(document, documentFrontmatter(documentLabel(repository.name, change.name, "spec"), document));
    }
  }
  return null;
}

/** The record of one change folder. Document paths are relative to its volume. */
export function changeRecord(snapshot: Snapshot, repository: RepositoryFolder, change: ChangeFolder): ChangeRecord {
  const repositoryName = repository.name;
  const match = CHANGE_NAME.exec(change.name);
  if (!match?.groups?.key || !match.groups.number || !match.groups.slug) {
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
  const key = match.groups.key;
  const number = match.groups.number;
  return {
    id: `${key}-${number}`,
    volume: repository.volume,
    key,
    ticket: spec.values?.ticket ?? null,
    remote: spec.values?.remote ?? null,
    branch: spec.values?.branch ?? null,
    merge_request: spec.values?.["merge-request"] ?? null,
    merge_request_status: spec.values?.["merge-request-status"] ?? null,
    harness_type: spec.values?.["harness-type"] ?? null,
    harness_model: spec.values?.["harness-model"] ?? null,
    review_request: spec.values?.["review-request"] === "yes",
    prerequisites: prerequisiteEntries(spec.values?.prerequisites).map((id) => ({ id, status: specificationStatus(snapshot, id) })),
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
  for (const repository of snapshot.repositories) {
    if (filters.repository && repository.name !== filters.repository) continue;
    if (filters.volume && repository.volume !== filters.volume) continue;
    for (const change of repository.changes) {
      if (!CHANGE_NAME.test(change.name)) continue;
      const record = changeRecord(snapshot, repository, change);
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

/** The record of the one change with this change ID. */
export function findChange(snapshot: Snapshot, changeId: string): ChangeRecord {
  requireChangeId(changeId);
  const matches: Array<{ repository: RepositoryFolder; change: ChangeFolder }> = [];
  for (const repository of snapshot.repositories) {
    for (const change of repository.changes) {
      if (change.name.startsWith(`${changeId}-`) && CHANGE_NAME.test(change.name)) matches.push({ repository, change });
    }
  }
  if (matches.length === 0) throw new LogbookError("change-not-found", `change not found: ${changeId}`, { change_id: changeId });
  if (matches.length > 1) {
    const paths = matches.map(({ repository, change }) => `${repository.volume}:${changeLabel(repository.name, change.name)}`);
    throw new CommandError(`change ID '${changeId}' is used by more than one change folder: ${paths.join(", ")}`, "refused");
  }
  return changeRecord(snapshot, matches[0].repository, matches[0].change);
}

/** The texts of a change's documents, with its record and folder name. */
export function changeTexts(
  snapshot: Snapshot,
  changeId: string,
): { record: ChangeRecord; folder: string; texts: Record<DocumentKind, string | null> } {
  const record = findChange(snapshot, changeId);
  const folder = `${record.id}-${record.slug}`;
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

/** Whether any key record holds this key in one of its key ranges. */
function keyIsRecorded(snapshot: Snapshot, key: string): boolean {
  return snapshot.repositories.some((repository) => repository.keyRecord?.ranges.some((range) => range.key === key));
}

/**
 * The next change ID for a repository key: the highest number used with the key
 * plus 1, across every repository's key ranges and change folders. Gaps stay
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
    for (const used of folderNumbers(repository, key)) number = Math.max(number, used + 1);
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

/** Refuses a key that already belongs to a different target repository. */
export function requireRepositoryKey(snapshot: Snapshot, key: string, repositoryId: string): void {
  const ownKeys = new Set(snapshot.repositories
    .filter((repository) => repository.name === repositoryId)
    .flatMap((repository) => repository.changes.map((change) => NUMBER_PREFIX.exec(change.name)?.[1])
      .filter((usedKey): usedKey is string => usedKey !== undefined)));
  if (ownKeys.size > 0 && !ownKeys.has(key)) {
    throw new CommandError(`repository '${repositoryId}' already uses key '${[...ownKeys].sort()[0]}'`, "refused");
  }
  for (const repository of snapshot.repositories) {
    if (repository.name === repositoryId) continue;
    if (repository.changes.some((change) => NUMBER_PREFIX.exec(change.name)?.[1] === key)) {
      throw new CommandError(`repository key '${key}' is already used by ${repository.volume}:${repository.name}`, "refused");
    }
  }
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
