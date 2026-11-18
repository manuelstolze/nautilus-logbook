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
import { documentFrontmatter, type FrontmatterResult } from "./frontmatter.ts";
import type { ChangeFolder, DocumentRead, Snapshot } from "./snapshot.ts";

export type ListFilters = { repository?: string; status?: string };

function documentStatus(document: DocumentRead, frontmatter: FrontmatterResult): string {
  if (document.type === "missing") return "missing";
  if (frontmatter.values === null) return "invalid";
  return frontmatter.values.status ?? "invalid";
}

/** The status of the specification of the first change with this change ID, or null when no change has it. */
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

/**
 * The record of a change folder. Its prerequisites are resolved against the
 * snapshot. Throws when the folder name is not a change name.
 */
export function changeRecord(snapshot: Snapshot, repository: string, change: ChangeFolder): ChangeRecord {
  const match = CHANGE_NAME.exec(change.name);
  if (!match?.groups?.key || !match.groups.number || !match.groups.slug) {
    throw new Error(`invalid change folder name: ${changeLabel(repository, change.name)}`);
  }
  const documents = {} as Record<DocumentKind, DocumentStatus>;
  let spec: FrontmatterResult = { values: null, errors: [] };
  for (const document of DOCUMENTS) {
    const path = documentLabel(repository, change.name, document);
    const frontmatter = documentFrontmatter(path, change.documents[document]);
    if (document === "spec") spec = frontmatter;
    documents[document] = { status: documentStatus(change.documents[document], frontmatter), path };
  }
  const key = match.groups.key;
  const number = match.groups.number;
  return {
    id: `${key}-${number}`,
    key,
    ticket: spec.values?.ticket ?? null,
    remote: spec.values?.remote ?? null,
    branch: spec.values?.branch ?? null,
    merge_request: spec.values?.["merge-request"] ?? null,
    merge_request_status: spec.values?.["merge-request-status"] ?? null,
    harness_type: spec.values?.["harness-type"] ?? null,
    prerequisites: prerequisiteEntries(spec.values?.prerequisites).map((id) => ({ id, status: specificationStatus(snapshot, id) })),
    queued: spec.values?.queued === "yes",
    claimed_by: spec.values?.["claimed-by"] ?? null,
    repository,
    number,
    slug: match.groups.slug,
    path: changeLabel(repository, change.name),
    documents,
  };
}

/** The changes in `changes/`, optionally of one repository and with a document in one status. */
export function listChanges(snapshot: Snapshot, filters: ListFilters = {}): ChangeRecord[] {
  const results: ChangeRecord[] = [];
  for (const repository of snapshot.repositories) {
    if (filters.repository && repository.name !== filters.repository) continue;
    for (const change of repository.changes) {
      if (!CHANGE_NAME.test(change.name)) continue;
      const record = changeRecord(snapshot, repository.name, change);
      const statuses = new Set(Object.values(record.documents).map((document) => document.status));
      if (filters.status && !statuses.has(filters.status)) continue;
      results.push(record);
    }
  }
  return results;
}

/** Throws a CommandError unless `changeId` has the form `<KEY>-<NNNN>`. */
export function requireChangeId(changeId: string): void {
  if (!CHANGE_ID.test(changeId)) throw new CommandError("expected <KEY>-<NNNN>");
}

/** The record of the one change with this change ID. */
export function findChange(snapshot: Snapshot, changeId: string): ChangeRecord {
  requireChangeId(changeId);
  const matches: Array<{ repository: string; change: ChangeFolder }> = [];
  for (const repository of snapshot.repositories) {
    for (const change of repository.changes) {
      if (change.name.startsWith(`${changeId}-`) && CHANGE_NAME.test(change.name)) {
        matches.push({ repository: repository.name, change });
      }
    }
  }
  if (matches.length === 0) throw new CommandError(`change not found: ${changeId}`);
  if (matches.length > 1) {
    const paths = matches.map(({ repository, change }) => changeLabel(repository, change.name));
    throw new CommandError(`change ID '${changeId}' is used by more than one change folder: ${paths.join(", ")}`);
  }
  return changeRecord(snapshot, matches[0].repository, matches[0].change);
}

/** The texts of a change's documents, with its record and folder name. Throws a CommandError for a document that cannot be read. */
export function changeTexts(
  snapshot: Snapshot,
  changeId: string,
): { record: ChangeRecord; folder: string; texts: Record<DocumentKind, string | null> } {
  const record = findChange(snapshot, changeId);
  const folder = `${record.id}-${record.slug}`;
  const change = snapshot.repositories
    .find((repository) => repository.name === record.repository)!
    .changes.find((candidate) => candidate.name === folder)!;
  const texts = {} as Record<DocumentKind, string | null>;
  for (const kind of DOCUMENTS) {
    const document = change.documents[kind];
    if (document.type === "unreadable") {
      throw new CommandError(`cannot read ${documentLabel(record.repository, folder, kind)}: ${document.error}`);
    }
    texts[kind] = document.type === "text" ? document.text : null;
  }
  return { record, folder, texts };
}

/** Throws a CommandError unless `key` is a valid repository key. */
export function requireKey(key: string): void {
  if (!KEY.test(key)) throw new CommandError(`invalid repository key: ${key} (expected <KEY>)`);
}

/** The lowest free change ID for a repository key, counting every folder in `changes/` that starts with it. */
export function nextChangeId(snapshot: Snapshot, key: string): string {
  requireKey(key);
  const used = new Set<number>();
  for (const repository of snapshot.repositories) {
    for (const change of repository.changes) {
      const match = NUMBER_PREFIX.exec(change.name);
      if (match?.[1] === key) used.add(Number(match[2]));
    }
  }
  let number = 1;
  while (used.has(number)) number += 1;
  return `${key}-${String(number).padStart(4, "0")}`;
}

export function requireRepositoryId(repository: string): void {
  if (!REPOSITORY_ID.test(repository)) {
    throw new CommandError(`invalid repository ID: ${repository} (expected lowercase kebab-case)`);
  }
}

export function requireSlug(slug: string): void {
  if (!SLUG.test(slug)) throw new CommandError(`invalid slug: ${slug} (expected lowercase kebab-case)`);
}

/** The path of a change folder, relative to the Logbook root. */
export function changePath(repository: string, changeId: string, slug: string): string {
  return changeLabel(repository, `${changeId}-${slug}`);
}
