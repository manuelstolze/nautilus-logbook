import {
  ALLOWED_FILES,
  CHANGE_ID,
  CHANGE_NAME,
  changeIdTokens,
  changeLabel,
  DOCUMENTS,
  documentLabel,
  entryLabel,
  FIELDS,
  HARNESS_MODEL,
  HARNESS_TYPE,
  HTTPS_URL,
  MACHINE,
  MERGE_REQUEST_STATUSES,
  NUMBER_PREFIX,
  prerequisiteEntries,
  REPOSITORY_ID,
  REQUIRED_DOCUMENTS,
  SCP_REMOTE,
  SSH_URL,
  STATUSES,
  TICKET,
  type DocumentKind,
  type Frontmatter,
} from "./change.ts";
import { splitDocument } from "./document.ts";
import { documentFrontmatter } from "./frontmatter.ts";
import { KEY_RECORD_FILE, rangeHolds, rangesOverlap, type KeyRange } from "./key-record.ts";
import { changeIdsOf, changeIndex, type ChangeIndex } from "./records.ts";
import type { DocumentRead, Snapshot } from "./snapshot.ts";

export type CheckFindings = { errors: string[]; warnings: string[] };

/**
 * A reference from an open change to a change in another volume, and its error.
 * `key` names the holding change folder, the document body or `prerequisites`,
 * and the referenced change folder, so it stays the same when an ID is renamed.
 */
export type CrossVolumeReference = { key: string; error: string };

export const SETUP_HINT = "Create one with: logbook init <name> <path>";

/**
 * Validates one document's frontmatter and adds the errors. Returns its fields,
 * or null when it has none. `changeId` is the ID of the document's change, when
 * its folder name has one.
 */
export function validateDocument(
  label: string,
  kind: DocumentKind,
  document: DocumentRead,
  errors: string[],
  changeId?: string,
): Frontmatter | null {
  const { values, errors: parseErrors } = documentFrontmatter(label, document);
  errors.push(...parseErrors);
  if (values === null) return null;

  for (const key of Object.keys(values)) {
    if (!FIELDS[kind].has(key)) {
      errors.push(`${label}: unknown frontmatter field '${key}'`);
    }
  }

  const ticket = values.ticket;
  if (kind === "spec" && ticket !== undefined && !TICKET.test(ticket)) {
    errors.push(`${label}: ticket must look like ABC-123`);
  }
  if (kind === "spec") {
    validateImplementationFields(label, values, errors);
    validateWorkflowFields(label, values, errors);
    validatePrerequisites(label, changeId, values, errors);
  }

  const status = values.status;
  if (!status || !STATUSES[kind].has(status as never)) {
    const allowed = [...STATUSES[kind]].sort().join(", ");
    errors.push(`${label}: invalid or missing status; expected one of ${allowed}`);
  }

  const approvalRequired = status === "approved" || status === "done";
  const approvalDate = values.approved;
  if (approvalRequired && approvalDate === undefined) {
    errors.push(`${label}: status '${status}' requires approved date`);
  } else if (!approvalRequired && approvalDate !== undefined) {
    errors.push(`${label}: approved is only allowed when status is approved or done`);
  }
  if (approvalDate !== undefined) {
    const date = new Date(`${approvalDate}T00:00:00.000Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(approvalDate) ||
      Number.isNaN(date.valueOf()) ||
      date.toISOString().slice(0, 10) !== approvalDate
    ) {
      errors.push(`${label}: approved must be a valid YYYY-MM-DD date`);
    }
  }

  const reason = values.reason;
  if (kind === "spec") {
    if (status === "abandoned" && !reason) {
      errors.push(`${label}: abandoned status requires a reason`);
    } else if (status !== "abandoned" && reason !== undefined) {
      errors.push(`${label}: reason is only allowed when status is abandoned`);
    }
  }
  return values;
}

/** The form error of a harness type, or null when it is valid. */
export function harnessTypeError(harnessType: string): string | null {
  return HARNESS_TYPE.test(harnessType)
    ? null
    : `harness-type must be a lowercase name (a-z, 0-9, -), at most 32 characters: ${harnessType}`;
}

/** The form error of a harness model, or null when it is valid. */
export function harnessModelError(harnessModel: string): string | null {
  return HARNESS_MODEL.test(harnessModel) && harnessModel !== "none"
    ? null
    : `harness-model must be one token of 1–100 non-whitespace, non-control characters and must not be 'none': ${harnessModel}`;
}

/** The form error of a review request, or null when it is valid. */
export function reviewRequestError(reviewRequest: string): string | null {
  return reviewRequest === "yes" ? null : `review-request must be yes: ${reviewRequest}`;
}

/** Validates the form and pairing of implementation fields. */
export function validateImplementationFields(label: string, values: Frontmatter, errors: string[]): void {
  const { remote, branch } = values;
  const mergeRequest = values["merge-request"];
  const mergeRequestStatus = values["merge-request-status"];
  const harnessType = values["harness-type"];
  const harnessModel = values["harness-model"];
  const reviewRequest = values["review-request"];
  if (remote !== undefined && branch === undefined) errors.push(`${label}: remote requires branch`);
  // A branch alone is valid, but a merge request needs the remote it was opened on.
  if (mergeRequest !== undefined && remote === undefined) {
    errors.push(`${label}: merge-request requires remote and branch`);
  }
  if (mergeRequest !== undefined && mergeRequestStatus === undefined) {
    errors.push(`${label}: merge-request requires merge-request-status`);
  }
  if (mergeRequestStatus !== undefined && mergeRequest === undefined) {
    errors.push(`${label}: merge-request-status requires merge-request`);
  }
  if (mergeRequestStatus !== undefined && !MERGE_REQUEST_STATUSES.has(mergeRequestStatus)) {
    const allowed = [...MERGE_REQUEST_STATUSES].sort().join(", ");
    errors.push(`${label}: merge-request-status must be one of ${allowed}`);
  }
  if (
    remote !== undefined &&
    (/[?#]/.test(remote) || ![HTTPS_URL, SSH_URL, SCP_REMOTE].some((form) => form.test(remote)))
  ) {
    errors.push(
      `${label}: remote must be an https://, ssh://, or user@host:path URL without credentials, query, or fragment`,
    );
  }
  if (mergeRequest !== undefined && !HTTPS_URL.test(mergeRequest)) {
    errors.push(`${label}: merge-request must be an https:// URL without user information`);
  }
  if (
    branch !== undefined &&
    (/\s/.test(branch) || branch.includes("..") || /^[-/]/.test(branch) || /(?:\/|\.lock)$/.test(branch))
  ) {
    errors.push(`${label}: branch must not contain spaces or '..', start with '-' or '/', or end with '/' or '.lock'`);
  }
  const harnessTypeProblem = harnessType === undefined ? null : harnessTypeError(harnessType);
  if (harnessTypeProblem !== null) errors.push(`${label}: ${harnessTypeProblem}`);
  const harnessModelProblem = harnessModel === undefined ? null : harnessModelError(harnessModel);
  if (harnessModelProblem !== null) errors.push(`${label}: ${harnessModelProblem}`);
  const reviewRequestProblem = reviewRequest === undefined ? null : reviewRequestError(reviewRequest);
  if (reviewRequestProblem !== null) errors.push(`${label}: ${reviewRequestProblem}`);
}

/** Validates the form of the queue flag, claim, and target machine. */
export function validateWorkflowFields(label: string, values: Frontmatter, errors: string[]): void {
  if (values.queued !== undefined && values.queued !== "yes") errors.push(`${label}: queued must be yes`);
  const machine = values["claimed-by"];
  if (machine !== undefined && !MACHINE.test(machine)) {
    errors.push(
      `${label}: claimed-by must be lowercase letters, digits, dots, and hyphens, start with a letter or digit, and have at most 63 characters`,
    );
  }
  const targetMachine = values["target-machine"];
  if (targetMachine !== undefined && !MACHINE.test(targetMachine)) {
    errors.push(
      `${label}: target-machine must be lowercase letters, digits, dots, and hyphens, start with a letter or digit, and have at most 63 characters`,
    );
  }
  if (targetMachine !== undefined && values.queued !== "yes") {
    errors.push(`${label}: target-machine requires queued: yes`);
  }
}

/** Validates the form of the prerequisites of one change: change IDs, each once, and not the change's own ID. */
export function validatePrerequisites(
  label: string,
  changeId: string | undefined,
  values: Frontmatter,
  errors: string[],
): void {
  const seen = new Set<string>();
  for (const entry of prerequisiteEntries(values.prerequisites)) {
    if (!CHANGE_ID.test(entry)) {
      errors.push(
        `${label}: prerequisite '${entry}' is not a change ID (expected <KEY>-<NNNN>, separated by a comma and a space)`,
      );
    } else if (seen.has(entry)) {
      errors.push(`${label}: prerequisite '${entry}' is listed twice`);
    } else if (entry === changeId) {
      errors.push(`${label}: prerequisite '${entry}' is the change itself`);
    }
    seen.add(entry);
  }
}

/**
 * One cycle for each group of changes that need each other: the shortest
 * cycle through the group's lowest change ID, in order. Changes outside a
 * group do not change its cycle, so an unrelated edit never reports a cycle
 * that was there before as a new one.
 */
function prerequisiteCycles(graph: Map<string, string[]>): string[][] {
  // Tarjan's algorithm for the strongly connected components.
  const index = new Map<string, number>();
  const lowest = new Map<string, number>();
  const stack: string[] = [];
  const groups: string[][] = [];
  const visit = (id: string): void => {
    index.set(id, index.size);
    lowest.set(id, index.get(id)!);
    stack.push(id);
    for (const next of graph.get(id) ?? []) {
      if (!index.has(next)) {
        visit(next);
        lowest.set(id, Math.min(lowest.get(id)!, lowest.get(next)!));
      } else if (stack.includes(next)) {
        lowest.set(id, Math.min(lowest.get(id)!, index.get(next)!));
      }
    }
    if (lowest.get(id) === index.get(id)) {
      const group: string[] = [];
      let member: string;
      do {
        member = stack.pop()!;
        group.push(member);
      } while (member !== id);
      if (group.length > 1) groups.push(group);
    }
  };
  for (const id of [...graph.keys()].sort()) {
    if (!index.has(id)) visit(id);
  }

  return groups
    .map((group) => {
      const members = new Set(group);
      const start = [...group].sort()[0];
      // Breadth-first search from the lowest ID back to itself, inside the group.
      const previous = new Map<string, string>();
      const queue = [start];
      while (queue.length > 0) {
        const id = queue.shift()!;
        for (const next of graph.get(id) ?? []) {
          if (!members.has(next) || previous.has(next)) continue;
          previous.set(next, id);
          if (next === start) {
            const cycle = [start];
            for (let step = previous.get(start)!; step !== start; step = previous.get(step)!) cycle.splice(1, 0, step);
            return cycle;
          }
          queue.push(next);
        }
      }
      throw new Error(`no cycle through ${start}`);
    })
    .sort((left, right) => left[0].localeCompare(right[0]));
}

/**
 * Validates the whole Logbook. Throws when the Logbook root could not be read,
 * after the root itself was found.
 */
export function checkLogbook(snapshot: Snapshot): CheckFindings {
  const errors: string[] = [];
  const warnings: string[] = [];
  const rangesByKey = new Map<string, Array<{ place: string; range: KeyRange }>>();
  const foldersByChangeId = new Map<string, string[]>();
  /** The prerequisites of each change, by the change's current ID. */
  const prerequisitesByChangeId = new Map<string, { label: string; ids: string[] }>();
  if (!snapshot.rootExists) return { errors: [`Logbook root not found: ${snapshot.root}`], warnings };

  if (snapshot.volumes.length === 0) warnings.push(`no volumes are registered. ${SETUP_HINT}`);
  for (const volume of snapshot.volumes) {
    if (!volume.exists) warnings.push(`volume '${volume.name}' is not available`);
    else if (!volume.isGitRepository) warnings.push(`volume '${volume.name}' is not a Git repository`);
  }

  if ("error" in snapshot.rootFolders) throw new Error(snapshot.rootFolders.error);
  for (const folder of snapshot.rootFolders) {
    for (const subfolder of folder.subfolders) {
      if (NUMBER_PREFIX.test(subfolder)) {
        const path = `${folder.name}/${subfolder}`;
        errors.push(`change folder outside volumes: ${path}; move it into a registered volume`);
      }
    }
  }

  const repositoryIds = new Map<string, Set<string>>();
  for (const repository of snapshot.repositories) {
    const repositoryName = repository.name;
    const volumeLabel = `volume '${repository.volume}': `;
    const label = (path: string) => `${volumeLabel}${path}`;
    const repositoryPlaces = repositoryIds.get(repositoryName) ?? new Set<string>();
    repositoryPlaces.add(repository.volume);
    repositoryIds.set(repositoryName, repositoryPlaces);
    if (!REPOSITORY_ID.test(repositoryName)) {
      errors.push(`${label(`invalid repository folder name: ${repositoryName} (expected lowercase kebab-case)`)}`);
    }

    const record = repository.keyRecord;
    if (repository.keyRecordError !== undefined) {
      errors.push(label(`invalid key record ${repositoryName}/${KEY_RECORD_FILE}: ${repository.keyRecordError}`));
    } else if (record === undefined) {
      errors.push(
        label(
          `repository folder '${repositoryName}' has no key record; add one with: logbook key add <KEY> --repo ${repositoryName}`,
        ),
      );
    }
    for (const range of record?.ranges ?? []) {
      const ranges = rangesByKey.get(range.key) ?? [];
      ranges.push({ place: `${repository.volume}:${repositoryName}`, range });
      rangesByKey.set(range.key, ranges);
    }

    for (const change of repository.changes) {
      const changePath = changeLabel(repositoryName, change.name);
      const changeName = `${repository.volume}:${changePath}`;
      const match = CHANGE_NAME.exec(change.name);
      let changeId: string | undefined;
      if (!match?.groups?.key || !match.groups.number) {
        errors.push(
          `${label(`invalid change folder name: ${changePath} (expected <KEY>-<NNNN>-<lowercase-kebab-case-slug>)`)}`,
        );
      } else {
        const key = match.groups.key;
        const number = match.groups.number;
        if (Number(number) === 0)
          errors.push(`${label(`invalid change folder number in ${changePath}: numbering starts at 0001`)}`);
        else if (record !== undefined && !record.ranges.some((range) => rangeHolds(range, key, Number(number)))) {
          errors.push(label(`change folder ${changePath} is outside the key ranges of repository '${repositoryName}'`));
        }
        changeId = `${key}-${number}`;
        const folders = foldersByChangeId.get(changeId) ?? [];
        folders.push(changeName);
        foldersByChangeId.set(changeId, folders);
      }

      if ("error" in change.entries) {
        errors.push(`${label(`cannot read ${changePath}: ${change.entries.error}`)}`);
        continue;
      }
      for (const entry of change.entries) {
        if (!ALLOWED_FILES.has(entry.name)) errors.push(`${label(`unexpected entry in ${changePath}: ${entry.name}`)}`);
        else if (!entry.isFile)
          errors.push(
            `${label(`document path is not a file: ${entryLabel(repositoryName, change.name, entry.name)}`)}`,
          );
      }

      for (const required of REQUIRED_DOCUMENTS) {
        if (change.documents[required].type === "missing") {
          errors.push(`${label(`missing required document: ${documentLabel(repositoryName, change.name, required)}`)}`);
        }
      }

      const metadata = {} as Record<DocumentKind, Frontmatter | null>;
      for (const kind of DOCUMENTS) {
        const document = change.documents[kind];
        const documentPath = documentLabel(repositoryName, change.name, kind);
        const findings: string[] = [];
        metadata[kind] =
          document.type === "missing" ? null : validateDocument(documentPath, kind, document, findings, changeId);
        errors.push(...findings.map((finding) => label(finding)));
      }
      const currentId = changeIdsOf(repository, change)?.current;
      if (changeId !== undefined && currentId !== undefined && metadata.spec?.prerequisites !== undefined) {
        const ids = [...new Set(prerequisiteEntries(metadata.spec.prerequisites))].filter(
          (id) => CHANGE_ID.test(id) && id !== changeId,
        );
        const specPath = documentLabel(repositoryName, change.name, "spec");
        const known = prerequisitesByChangeId.get(currentId);
        prerequisitesByChangeId.set(currentId, {
          label: known?.label ?? label(specPath),
          ids: [...(known?.ids ?? []), ...ids],
        });
      }

      const specStatus = metadata.spec?.status;
      const planStatus = metadata.plan?.status;
      const tasksStatus = metadata.tasks?.status;
      if (specStatus && STATUSES.spec.has(specStatus as never) && specStatus !== "abandoned") {
        const specIsApproved = specStatus === "approved" || specStatus === "done";
        const planIsApproved = planStatus === "approved";
        if (specIsApproved !== planIsApproved)
          errors.push(`${label(`specification and plan approval states differ in ${changePath}`)}`);
        else if (specIsApproved && metadata.plan !== null && metadata.spec?.approved !== metadata.plan.approved) {
          errors.push(`${label(`specification and plan approval dates differ in ${changePath}`)}`);
        }
      }
      if (
        metadata.tasks !== null &&
        tasksStatus !== "draft" &&
        specStatus !== "abandoned" &&
        ((specStatus !== "approved" && specStatus !== "done") || planStatus !== "approved")
      )
        errors.push(`${label(`task list requires an approved specification and plan in ${changePath}`)}`);
      if (specStatus === "done" && tasksStatus !== "approved") {
        errors.push(`${label(`done specification requires an approved task list in ${changePath}`)}`);
      }
    }
  }

  for (const [repository, volumes] of repositoryIds) {
    if (volumes.size > 1)
      errors.push(`repository '${repository}' has folders in more than one volume: ${[...volumes].sort().join(", ")}`);
  }
  for (const [key, ranges] of [...rangesByKey.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    const overlapping = new Set<string>();
    for (const [index, one] of ranges.entries()) {
      for (const other of ranges.slice(index + 1)) {
        if (one.place !== other.place && rangesOverlap(one.range, other.range))
          overlapping.add(one.place).add(other.place);
      }
    }
    if (overlapping.size > 0) {
      const volumes = [...new Set([...overlapping].map((place) => place.split(":", 1)[0]))].sort();
      errors.push(
        `volume ${volumes.join(", ")}: key '${key}' has overlapping key ranges in more than one repository: ${[...overlapping].sort().join(", ")}`,
      );
    }
  }
  for (const [changeId, folders] of [...foldersByChangeId.entries()].sort(([left], [right]) =>
    left.localeCompare(right),
  )) {
    if (folders.length > 1) {
      const volumes = [...new Set(folders.map((folder) => folder.slice(0, folder.indexOf(":"))))].sort();
      errors.push(
        `volume ${volumes.join(", ")}: change ID '${changeId}' is used by more than one change folder: ${folders.join(", ")}`,
      );
    }
  }

  // Current and former IDs resolve through the key ranges; each must name at most one change.
  const index = changeIndex(snapshot);
  const currentIds = new Map<string, string>();
  const volumeByChange = new Map<string, string[]>();
  for (const [id, locations] of [...index.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    const places = locations.map(
      ({ repository, change }) => `${repository.volume}:${changeLabel(repository.name, change.name)}`,
    );
    if (locations.length > 1) {
      // A folder ID used twice is reported above.
      if ((foldersByChangeId.get(id)?.length ?? 0) > 1) continue;
      const volumes = [...new Set(locations.map(({ repository }) => repository.volume))].sort();
      errors.push(
        `volume ${volumes.join(", ")}: change ID '${id}' resolves to more than one change through key ranges: ${places.join(", ")}`,
      );
      continue;
    }
    const { repository, change } = locations[0];
    const current = changeIdsOf(repository, change)!.current;
    currentIds.set(id, current);
    const volumes = volumeByChange.get(current) ?? [];
    if (!volumes.includes(repository.volume)) volumes.push(repository.volume);
    volumeByChange.set(current, volumes);
  }

  const graph = new Map<string, string[]>();
  for (const [changeId, { label, ids }] of prerequisitesByChangeId) {
    const targets: string[] = [];
    const named = new Map<string, string>();
    for (const id of ids) {
      if (!index.has(id)) {
        errors.push(`${label}: prerequisite '${id}' is not a change in the Logbook`);
        continue;
      }
      const target = currentIds.get(id);
      if (target === undefined) continue;
      if (target === changeId) errors.push(`${label}: prerequisite '${id}' is the change itself`);
      else if (named.has(target))
        errors.push(`${label}: prerequisites '${named.get(target)}' and '${id}' name the same change`);
      else {
        named.set(target, id);
        targets.push(target);
      }
    }
    graph.set(changeId, targets);
  }
  for (const cycle of prerequisiteCycles(graph)) {
    const volumes = [...new Set(cycle.flatMap((id) => volumeByChange.get(id) ?? []))].sort();
    errors.push(`volume ${volumes.join(", ")}: prerequisites form a cycle: ${[...cycle, cycle[0]].join(" -> ")}`);
  }
  errors.push(...crossVolumeReferences(snapshot, index).map((reference) => reference.error));
  return { errors, warnings };
}

/**
 * The references from each open change, one whose specification is draft or
 * approved, to a change in another registered volume: a current or former
 * change ID in a document body or in the prerequisites. One reference per
 * holding change, place, and referenced change. A text that names no change,
 * or more than one, is no reference; `checkLogbook` reports the latter.
 */
export function crossVolumeReferences(
  snapshot: Snapshot,
  index: ChangeIndex = changeIndex(snapshot),
): CrossVolumeReference[] {
  const references: CrossVolumeReference[] = [];
  for (const repository of snapshot.repositories) {
    for (const change of repository.changes) {
      const spec = documentFrontmatter("", change.documents.spec).values;
      if (spec?.status !== "draft" && spec?.status !== "approved") continue;
      const holder = `${repository.volume}:${changeLabel(repository.name, change.name)}`;
      const places: Array<{ place: string; label: string; ids: string[] }> = DOCUMENTS.map((kind) => ({
        place: kind,
        label: `${documentLabel(repository.name, change.name, kind)}: body`,
        ids: changeIdTokens(documentBody(change.documents[kind])),
      }));
      places.push({
        place: "prerequisites",
        label: `${documentLabel(repository.name, change.name, "spec")}: field prerequisites`,
        ids: [...new Set(prerequisiteEntries(spec.prerequisites))].filter((id) => CHANGE_ID.test(id)),
      });
      for (const { place, label, ids } of places) {
        // The IDs as written, by the referenced change folder.
        const written = new Map<string, { current: string; volume: string; ids: string[] }>();
        for (const id of ids) {
          const locations = index.get(id) ?? [];
          if (locations.length !== 1 || locations[0].repository.volume === repository.volume) continue;
          const target = locations[0];
          const folder = `${target.repository.volume}:${changeLabel(target.repository.name, target.change.name)}`;
          const entry = written.get(folder) ?? {
            current: changeIdsOf(target.repository, target.change)!.current,
            volume: target.repository.volume,
            ids: [],
          };
          entry.ids.push(id);
          written.set(folder, entry);
        }
        for (const [folder, { current, volume, ids: names }] of written) {
          const as =
            names.length === 1 && names[0] === current ? "" : ` (written ${names.map((id) => `'${id}'`).join(", ")})`;
          references.push({
            key: `${holder}|${place}|${folder}`,
            error: `volume '${repository.volume}': ${label} names change '${current}'${as} in volume '${volume}'; a change may name only changes in its own volume`,
          });
        }
      }
    }
  }
  return references;
}

/** The body of a document after its frontmatter, or nothing when it is missing, unreadable, or malformed. */
function documentBody(document: DocumentRead): string {
  if (document.type !== "text") return "";
  try {
    return splitDocument("", document.text).body;
  } catch {
    return "";
  }
}
