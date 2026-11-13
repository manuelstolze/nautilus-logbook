import {
  ALLOWED_FILES,
  CHANGE_NAME,
  changeLabel,
  CHANGES_DIR,
  DOCUMENTS,
  documentLabel,
  entryLabel,
  FIELDS,
  HTTPS_URL,
  MERGE_REQUEST_STATUSES,
  NUMBER_PREFIX,
  REPOSITORY_ID,
  REQUIRED_DOCUMENTS,
  SCP_REMOTE,
  SSH_URL,
  STATUSES,
  TICKET,
  type DocumentKind,
  type Frontmatter,
} from "./change.ts";
import { documentFrontmatter } from "./frontmatter.ts";
import type { DocumentRead, Snapshot } from "./snapshot.ts";

export type CheckFindings = { errors: string[]; warnings: string[] };

export const SETUP_HINT = `Set it up with: git init ${CHANGES_DIR}, or git clone <url> ${CHANGES_DIR}`;

/** Validates one document's frontmatter and adds the errors. Returns its fields, or null when it has none. */
export function validateDocument(
  label: string,
  kind: DocumentKind,
  document: DocumentRead,
  errors: string[],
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
  if (kind === "spec") validateImplementationFields(label, values, errors);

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

/** Validates the form and pairing of `remote`, `branch`, `merge-request`, and `merge-request-status`. */
export function validateImplementationFields(label: string, values: Frontmatter, errors: string[]): void {
  const { remote, branch } = values;
  const mergeRequest = values["merge-request"];
  const mergeRequestStatus = values["merge-request-status"];
  if (remote !== undefined && branch === undefined) errors.push(`${label}: remote requires branch`);
  if (branch !== undefined && remote === undefined) errors.push(`${label}: branch requires remote`);
  if (mergeRequest !== undefined && remote === undefined && branch === undefined) {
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
    errors.push(`${label}: remote must be an https://, ssh://, or user@host:path URL without credentials, query, or fragment`);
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
}

/**
 * Validates the whole Logbook. Throws when the Logbook root could not be read,
 * after the root itself was found.
 */
export function checkLogbook(snapshot: Snapshot): CheckFindings {
  const errors: string[] = [];
  const warnings: string[] = [];
  const repositoriesByKey = new Map<string, Set<string>>();
  const foldersByChangeId = new Map<string, string[]>();
  if (!snapshot.rootExists) {
    return { errors: [`Logbook root not found: ${snapshot.root}`], warnings };
  }
  if (!snapshot.changesExists) {
    warnings.push(`${CHANGES_DIR}/ not found; the Logbook has no changes. ${SETUP_HINT}`);
  } else if (!snapshot.changesIsGitRepository) {
    warnings.push(`${CHANGES_DIR}/ is not a Git repository; approvals cannot be committed. ${SETUP_HINT}`);
  }

  if ("error" in snapshot.rootFolders) throw new Error(snapshot.rootFolders.error);
  for (const folder of snapshot.rootFolders) {
    for (const subfolder of folder.subfolders) {
      if (NUMBER_PREFIX.test(subfolder)) {
        const path = `${folder.name}/${subfolder}`;
        errors.push(`change folder outside ${CHANGES_DIR}/: ${path}; move it to ${CHANGES_DIR}/${path}`);
      }
    }
  }

  for (const repository of snapshot.repositories) {
    const repositoryName = repository.name;
    if (!REPOSITORY_ID.test(repositoryName)) {
      errors.push(`invalid repository folder name: ${repositoryName} (expected lowercase kebab-case)`);
    }

    const repositoryKeys = new Set<string>();
    for (const change of repository.changes) {
      const label = changeLabel(repositoryName, change.name);
      const match = CHANGE_NAME.exec(change.name);
      if (!match?.groups?.key || !match.groups.number) {
        errors.push(`invalid change folder name: ${label} (expected <KEY>-<NNNN>-<lowercase-kebab-case-slug>)`);
      } else {
        const key = match.groups.key;
        const number = match.groups.number;
        if (Number(number) === 0) {
          errors.push(`invalid change folder number in ${label}: numbering starts at 0001`);
        }
        repositoryKeys.add(key);
        const repositories = repositoriesByKey.get(key) ?? new Set<string>();
        repositories.add(repositoryName);
        repositoriesByKey.set(key, repositories);
        const changeId = `${key}-${number}`;
        const folders = foldersByChangeId.get(changeId) ?? [];
        folders.push(label);
        foldersByChangeId.set(changeId, folders);
      }

      if ("error" in change.entries) {
        errors.push(`cannot read ${label}: ${change.entries.error}`);
        continue;
      }
      for (const entry of change.entries) {
        if (!ALLOWED_FILES.has(entry.name)) {
          errors.push(`unexpected entry in ${label}: ${entry.name}`);
        } else if (!entry.isFile) {
          errors.push(`document path is not a file: ${entryLabel(repositoryName, change.name, entry.name)}`);
        }
      }

      for (const required of REQUIRED_DOCUMENTS) {
        if (change.documents[required].type === "missing") {
          errors.push(`missing required document: ${documentLabel(repositoryName, change.name, required)}`);
        }
      }

      const metadata = {} as Record<DocumentKind, Frontmatter | null>;
      for (const kind of DOCUMENTS) {
        const document = change.documents[kind];
        metadata[kind] = document.type === "missing"
          ? null
          : validateDocument(documentLabel(repositoryName, change.name, kind), kind, document, errors);
      }

      const specStatus = metadata.spec?.status;
      const planStatus = metadata.plan?.status;
      const tasksStatus = metadata.tasks?.status;
      if (specStatus && STATUSES.spec.has(specStatus as never) && specStatus !== "abandoned") {
        const specIsApproved = specStatus === "approved" || specStatus === "done";
        const planIsApproved = planStatus === "approved";
        if (specIsApproved !== planIsApproved) {
          errors.push(`specification and plan approval states differ in ${label}`);
        } else if (specIsApproved && metadata.plan !== null) {
          if (metadata.spec?.approved !== metadata.plan.approved) {
            errors.push(`specification and plan approval dates differ in ${label}`);
          }
        }
      }

      // A draft task list may follow a spec and plan that went back to draft after a change.
      if (
        metadata.tasks !== null &&
        tasksStatus !== "draft" &&
        specStatus !== "abandoned" &&
        ((specStatus !== "approved" && specStatus !== "done") || planStatus !== "approved")
      ) {
        errors.push(`task list requires an approved specification and plan in ${label}`);
      }
      if (specStatus === "done" && tasksStatus !== "approved") {
        errors.push(`done specification requires an approved task list in ${label}`);
      }
    }

    if (repositoryKeys.size > 1) {
      errors.push(`repository folder '${repositoryName}' uses more than one key: ${[...repositoryKeys].sort().join(", ")}`);
    }
  }

  const sortedRepositoriesByKey = [...repositoriesByKey.entries()].sort(([left], [right]) => left.localeCompare(right));
  for (const [key, repositories] of sortedRepositoriesByKey) {
    if (repositories.size > 1) {
      errors.push(`key '${key}' is used in more than one repository folder: ${[...repositories].sort().join(", ")}`);
    }
  }
  const sortedFoldersByChangeId = [...foldersByChangeId.entries()].sort(([left], [right]) => left.localeCompare(right));
  for (const [changeId, folders] of sortedFoldersByChangeId) {
    if (folders.length > 1) {
      errors.push(`change ID '${changeId}' is used by more than one change folder: ${folders.join(", ")}`);
    }
  }
  return { errors, warnings };
}
