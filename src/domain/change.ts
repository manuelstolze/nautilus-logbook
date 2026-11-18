// The Logbook's names, patterns, documents, statuses, and fields.

const KEBAB_CASE = "[a-z0-9]+(?:-[a-z0-9]+)*";
const KEY_PATTERN = "[A-Z][A-Z0-9]{1,4}";

export const KEY = new RegExp(`^${KEY_PATTERN}$`);
export const CHANGE_NAME = new RegExp(`^(?<key>${KEY_PATTERN})-(?<number>[0-9]{4})-(?<slug>${KEBAB_CASE})$`);
export const CHANGE_ID = new RegExp(`^(?<key>${KEY_PATTERN})-(?<number>[0-9]{4})$`);
export const REPOSITORY_ID = new RegExp(`^${KEBAB_CASE}$`);
export const SLUG = new RegExp(`^${KEBAB_CASE}$`);
export const NUMBER_PREFIX = new RegExp(`^(${KEY_PATTERN})-([0-9]{4})-`);
export const KEY_NAME = /^[a-z][a-z0-9_-]*$/;
export const TICKET = /^[A-Z][A-Z0-9]*-[0-9]+$/;

export const DOCUMENTS = ["spec", "plan", "tasks"] as const;
export const ALLOWED_FILES = new Set(["spec.md", "plan.md", "tasks.md"]);
export const REQUIRED_DOCUMENTS = ["spec", "plan"] as const;
export const STATUSES = {
  spec: new Set(["draft", "approved", "done", "abandoned"]),
  plan: new Set(["draft", "approved"]),
  tasks: new Set(["draft", "approved"]),
} as const;
export const IMPLEMENTATION_FIELDS = ["remote", "branch", "merge-request", "merge-request-status", "harness-type"] as const;
/** Fields that record workflow state, not the change's meaning. Setting them keeps every approval. */
export const WORKFLOW_FIELDS = ["queued", "claimed-by"] as const;
export const FIELDS = {
  spec: new Set<string>(["status", "approved", "reason", "ticket", "prerequisites", ...IMPLEMENTATION_FIELDS, ...WORKFLOW_FIELDS]),
  plan: new Set<string>(["status", "approved"]),
  tasks: new Set<string>(["status", "approved"]),
} as const;
export const MERGE_REQUEST_STATUSES = new Set(["draft", "open", "merged", "closed"]);
export const HTTPS_URL = /^https:\/\/[^\s/?#@]+(?:[/?#]\S*)?$/;
export const SSH_URL = /^ssh:\/\/(?:[^\s/?#@:]+@)?[^\s/?#@]+(?:[/?#]\S*)?$/;
export const SCP_REMOTE = /^[^\s/@:]+@[^\s/@:]+:\S+$/;
/** The harness type of the implementation agent that the change owner chose, such as `claude` or `pi`. */
export const HARNESS_TYPE = /^[a-z][a-z0-9-]{0,31}$/;
/** The name of a machine that claims a change. */
export const MACHINE = /^[a-z0-9][a-z0-9.-]{0,62}$/;
/** The separator of the change IDs in `prerequisites`. */
export const PREREQUISITE_SEPARATOR = ", ";

/** The folder at the Logbook root that holds every change folder. */
export const CHANGES_DIR = "changes";
/** Folders at the Logbook root that `check` does not scan for the old layout. */
export const TOOL_DIRS = new Set(["brand", "docs", "templates", "scripts", "tests", "node_modules", "dist", "coverage"]);

export type DocumentKind = (typeof DOCUMENTS)[number];
export type Frontmatter = Record<string, string>;
export type DocumentStatus = { status: string; path: string };
export type ChangeRecord = {
  id: string;
  key: string;
  ticket: string | null;
  remote: string | null;
  branch: string | null;
  merge_request: string | null;
  merge_request_status: string | null;
  harness_type: string | null;
  /** The prerequisites in their recorded order, with the status of each one's specification, or null for an ID that no change has. */
  prerequisites: Array<{ id: string; status: string | null }>;
  queued: boolean;
  claimed_by: string | null;
  repository: string;
  number: string;
  slug: string;
  path: string;
  documents: Record<DocumentKind, DocumentStatus>;
};

/** The entries of a `prerequisites` value in their recorded order. Without the field there are none. */
export function prerequisiteEntries(value: string | undefined): string[] {
  return value === undefined ? [] : value.split(PREREQUISITE_SEPARATOR);
}

/** An error that the CLI reports with exit code 1. Any other error, including an argument parsing error, exits with code 2. */
export class CommandError extends Error {}

// Labels are paths relative to the Logbook root, joined with `/`.

/** The label of a change folder in `changes/`. */
export function changeLabel(repository: string, change: string): string {
  return `${CHANGES_DIR}/${repository}/${change}`;
}

/** The label of an entry, such as a document, in a change folder in `changes/`. */
export function entryLabel(repository: string, change: string, entry: string): string {
  return `${changeLabel(repository, change)}/${entry}`;
}

/** The path of a document relative to `changes/`, as the change store and Git use it. */
export function documentFile(repository: string, change: string, kind: DocumentKind): string {
  return `${repository}/${change}/${kind}.md`;
}

/** The label of a document in a change folder in `changes/`. */
export function documentLabel(repository: string, change: string, kind: DocumentKind): string {
  return entryLabel(repository, change, `${kind}.md`);
}
