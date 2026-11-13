import { CommandError, IMPLEMENTATION_FIELDS, type DocumentKind } from "./change.ts";
import { documentFields, joinDocument, removeField, setBody, setField, splitDocument, type DocumentParts } from "./document.ts";

// What each write command changes, as pure functions from the current
// document texts to the new ones. A missing document is null.

export type ChangeTexts = Record<DocumentKind, string | null>;
/** The new texts of the documents an edit may change. A text equal to the current one is no change. */
export type NewTexts = Partial<Record<DocumentKind, string>>;
export type ImplementationField = (typeof IMPLEMENTATION_FIELDS)[number];
export type ImplementationValues = Partial<Record<ImplementationField, string>>;

const APPROVED = new Set(["approved", "done"]);

function parts(changeId: string, texts: ChangeTexts, kind: DocumentKind): DocumentParts {
  const text = texts[kind];
  if (text === null) throw new CommandError(`${changeId} has no ${kind}`);
  return splitDocument(`${changeId} ${kind}`, text);
}

function statusOf(changeId: string, texts: ChangeTexts, kind: DocumentKind): string | null {
  return texts[kind] === null ? null : (documentFields(parts(changeId, texts, kind)).status ?? null);
}

function withStatus(document: DocumentParts, status: string, approved?: string): DocumentParts {
  const changed = setField(document, "status", status);
  return approved === undefined ? removeField(changed, "approved") : setField(changed, "approved", approved);
}

function requireOneLine(name: string, value: string | undefined): string {
  const trimmed = value?.trim() ?? "";
  if (!trimmed || /[\r\n]/.test(trimmed)) throw new CommandError(`${name} must be one non-empty line`);
  return trimmed;
}

function requireApprovedSpecAndPlan(changeId: string, texts: ChangeTexts, what: string): void {
  if (statusOf(changeId, texts, "spec") !== "approved" || statusOf(changeId, texts, "plan") !== "approved") {
    throw new CommandError(`${what} needs an approved spec and plan in ${changeId}`);
  }
}

/** Fills the titles of the specification and plan templates. Both are drafts. */
export function newChange(templates: { spec: string; plan: string }, title: string | undefined): { spec: string; plan: string } {
  const filled = requireOneLine("title", title);
  const fill = (kind: "spec" | "plan") => {
    const document = splitDocument(`template ${kind}`, templates[kind]);
    const heading = /^(# [^\n]*)<title>/m;
    if (!heading.test(document.body)) throw new Error(`template ${kind} has no '<title>' in its heading`);
    return joinDocument(withStatus({ ...document, body: document.body.replace(heading, `$1${filled}`) }, "draft"));
  };
  return { spec: fill("spec"), plan: fill("plan") };
}

/**
 * Replaces a document's body and keeps its frontmatter. Writing to an approved
 * document sets every approved document of the change back to draft, unless
 * `fix` names a small fix. A missing task list is created as a draft.
 */
export function writeBody(
  changeId: string,
  texts: ChangeTexts,
  kind: DocumentKind,
  body: string,
  fix?: string,
): NewTexts {
  if (!body.trim()) throw new CommandError("the document body is empty");
  if (body.startsWith("---")) throw new CommandError("the document body must not start with '---'; send it without frontmatter");
  if (fix !== undefined) requireOneLine("--fix", fix);

  if (texts[kind] === null) {
    if (kind !== "tasks") throw new CommandError(`${changeId} has no ${kind}`);
    if (fix !== undefined) throw new CommandError(`--fix needs an existing task list in ${changeId}`);
    requireApprovedSpecAndPlan(changeId, texts, "a task list");
    return { tasks: `---\nstatus: draft\n---\n\n${body}` };
  }

  const document = parts(changeId, texts, kind);
  const result: NewTexts = { [kind]: joinDocument(setBody(document, body)) };
  if (result[kind] === texts[kind] || fix !== undefined) return result;
  if (!APPROVED.has(documentFields(document).status ?? "")) return result;

  for (const other of ["spec", "plan", "tasks"] as const) {
    const text = result[other] ?? texts[other];
    if (text === null) continue;
    const current = splitDocument(`${changeId} ${other}`, text);
    if (other === "tasks" || APPROVED.has(documentFields(current).status ?? "")) {
      result[other] = joinDocument(withStatus(current, "draft"));
    }
  }
  return result;
}

/** Approves the specification and plan together, or the task list alone, on `date`. */
export function approve(changeId: string, texts: ChangeTexts, kinds: string[], date: string): NewTexts {
  const request = [...kinds].sort().join(" ");
  if (request === "plan spec") {
    for (const kind of ["spec", "plan"] as const) {
      const status = statusOf(changeId, texts, kind);
      if (status !== "draft") throw new CommandError(`cannot approve ${changeId} ${kind}: its status is ${status}, not draft`);
    }
    return {
      spec: joinDocument(withStatus(parts(changeId, texts, "spec"), "approved", date)),
      plan: joinDocument(withStatus(parts(changeId, texts, "plan"), "approved", date)),
    };
  }
  if (request === "tasks") {
    requireApprovedSpecAndPlan(changeId, texts, "approving the task list");
    if (texts.tasks === null) throw new CommandError(`${changeId} has no tasks`);
    const status = statusOf(changeId, texts, "tasks");
    if (status !== "draft") throw new CommandError(`cannot approve ${changeId} tasks: its status is ${status}, not draft`);
    return { tasks: joinDocument(withStatus(parts(changeId, texts, "tasks"), "approved", date)) };
  }
  throw new CommandError("approve takes 'spec plan' together or 'tasks' alone");
}

/** Sets an approved specification to done when the plan and task list are approved. It keeps the approval date. */
export function markDone(changeId: string, texts: ChangeTexts): NewTexts {
  const missing = (["spec", "plan", "tasks"] as const).filter((kind) => statusOf(changeId, texts, kind) !== "approved");
  if (missing.length > 0) {
    throw new CommandError(`cannot mark ${changeId} done: ${missing.join(", ")} must be approved`);
  }
  return { spec: joinDocument(setField(parts(changeId, texts, "spec"), "status", "done")) };
}

/** Abandons a change from any status with a one-line reason. */
export function abandon(changeId: string, texts: ChangeTexts, reason: string | undefined): NewTexts {
  const line = requireOneLine("--reason", reason);
  const spec = withStatus(parts(changeId, texts, "spec"), "abandoned");
  return { spec: joinDocument(setField(spec, "reason", line)) };
}

/**
 * Sets implementation fields in the specification and keeps its status and
 * approval date. `merge request` names a change beyond `remote` and `branch`.
 */
export function recordFields(
  changeId: string,
  texts: ChangeTexts,
  values: ImplementationValues,
): { texts: NewTexts; what: "branch" | "merge request" } {
  const given = IMPLEMENTATION_FIELDS.filter((field) => values[field] !== undefined);
  if (given.length === 0) {
    throw new CommandError("record needs at least one of --remote, --branch, --merge-request, --merge-request-status");
  }
  let spec = parts(changeId, texts, "spec");
  const before = documentFields(spec);
  const changed: ImplementationField[] = [];
  for (const field of given) {
    const value = requireOneLine(`--${field}`, values[field]);
    if (before[field] !== value) changed.push(field);
    spec = setField(spec, field, value);
  }
  const what = changed.every((field) => field === "remote" || field === "branch") ? "branch" : "merge request";
  return { texts: { spec: joinDocument(spec) }, what };
}
