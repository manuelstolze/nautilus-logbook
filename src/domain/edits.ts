import {
  CommandError,
  DOCUMENTS,
  IMPLEMENTATION_FIELDS,
  PREREQUISITE_SEPARATOR,
  TICKET,
  type DocumentKind,
} from "./change.ts";
import { LogbookError } from "./errors.ts";
import {
  documentFields,
  joinDocument,
  removeField,
  setBody,
  setField,
  splitDocument,
  type DocumentParts,
} from "./document.ts";
import { harnessModelError, harnessTypeError } from "./validation.ts";

// What each write command changes, as pure functions from the current
// document texts to the new ones. A missing document is null.

export type ChangeTexts = Record<DocumentKind, string | null>;
/** The new texts of the documents an edit may change. A text equal to the current one is no change. */
export type NewTexts = Partial<Record<DocumentKind, string>>;
export type ImplementationField = (typeof IMPLEMENTATION_FIELDS)[number];
export type ImplementationValues = Partial<Record<ImplementationField, string>>;
/** The values `record` takes: implementation fields and the ticket, which is no implementation field. */
export type RecordValues = ImplementationValues & { ticket?: string };

const APPROVED = new Set(["approved", "done"]);

function parts(changeId: string, texts: ChangeTexts, kind: DocumentKind): DocumentParts {
  const text = texts[kind];
  if (text === null) throw new CommandError(`${changeId} has no ${kind}`, "not-found");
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
  if (!trimmed || /[\r\n]/.test(trimmed)) throw new CommandError(`${name} must be one non-empty line`, "usage");
  return trimmed;
}

/** Throws a CommandError when the change is done or abandoned. */
function requireOpen(changeId: string, texts: ChangeTexts, what: string): void {
  const status = statusOf(changeId, texts, "spec");
  if (status === "done" || status === "abandoned")
    throw new CommandError(`cannot ${what} ${changeId}: it is ${status}`, "refused");
}

/** Throws a CommandError unless the change is open and its specification, plan, and task list are approved. */
function requireApprovedChange(changeId: string, texts: ChangeTexts, what: string): void {
  requireOpen(changeId, texts, what);
  const missing = DOCUMENTS.filter((kind) => statusOf(changeId, texts, kind) !== "approved");
  if (missing.length > 0) {
    throw new LogbookError("approval-order", `cannot ${what} ${changeId}: ${missing.join(", ")} must be approved`, {
      change_id: changeId,
      documents: missing,
    });
  }
}

/**
 * Sets every approved document of a change back to draft, and a task list in
 * any case, and removes the queue flag. Starts from the new texts in `result`.
 */
function resetApprovals(changeId: string, texts: ChangeTexts, result: NewTexts): NewTexts {
  for (const kind of DOCUMENTS) {
    const text = result[kind] ?? texts[kind];
    if (text === null) continue;
    const current = splitDocument(`${changeId} ${kind}`, text);
    const fields = documentFields(current);
    let reset = current;
    if (kind === "tasks" || APPROVED.has(fields.status ?? "")) reset = withStatus(reset, "draft");
    if (kind === "spec") {
      if (fields.queued !== undefined) reset = removeField(reset, "queued");
      if (fields["target-machine"] !== undefined) reset = removeField(reset, "target-machine");
    }
    if (reset !== current) result[kind] = joinDocument(reset);
  }
  return result;
}

function requireApprovedSpecAndPlan(changeId: string, texts: ChangeTexts, what: string): void {
  if (statusOf(changeId, texts, "spec") !== "approved" || statusOf(changeId, texts, "plan") !== "approved") {
    throw new LogbookError("approval-order", `${what} needs an approved spec and plan in ${changeId}`, {
      change_id: changeId,
      documents: ["spec", "plan"],
    });
  }
}

const TICKET_FORM = "ticket must look like ABC-123";

/** Fills the titles of the specification and plan templates. Both are drafts. */
export function newChange(
  templates: { spec: string; plan: string },
  title: string | undefined,
  ticket?: string,
): { spec: string; plan: string } {
  const filled = requireOneLine("title", title);
  if (ticket !== undefined && !TICKET.test(ticket)) throw new CommandError(TICKET_FORM, "usage");
  const fill = (kind: "spec" | "plan") => {
    const document = splitDocument(`template ${kind}`, templates[kind]);
    const heading = /^(# [^\n]*)<title>/m;
    if (!heading.test(document.body)) throw new Error(`template ${kind} has no '<title>' in its heading`);
    const draft = withStatus({ ...document, body: document.body.replace(heading, `$1${filled}`) }, "draft");
    return joinDocument(kind === "spec" && ticket !== undefined ? setField(draft, "ticket", ticket) : draft);
  };
  return { spec: fill("spec"), plan: fill("plan") };
}

/**
 * Replaces a document's body and keeps its frontmatter. Without `fix`, it
 * refuses a done or abandoned change, and writing to an approved document
 * sets every approved document of the change back to draft and removes the
 * queue flag and target machine. With `fix`, which names a small fix, it
 * keeps every status, date, and field. A missing task list is created as a
 * draft.
 */
export function writeBody(
  changeId: string,
  texts: ChangeTexts,
  kind: DocumentKind,
  body: string,
  fix?: string,
): NewTexts {
  if (!body.trim()) throw new CommandError("the document body is empty", "usage");
  if (body.startsWith("---"))
    throw new CommandError("the document body must not start with '---'; send it without frontmatter", "usage");
  if (fix !== undefined) requireOneLine("--fix", fix);

  if (texts[kind] === null) {
    if (kind !== "tasks") throw new CommandError(`${changeId} has no ${kind}`, "not-found");
    if (fix !== undefined) throw new CommandError(`--fix needs an existing task list in ${changeId}`, "refused");
    requireApprovedSpecAndPlan(changeId, texts, "a task list");
    return { tasks: `---\nstatus: draft\n---\n\n${body}` };
  }

  if (fix === undefined) requireOpen(changeId, texts, "write to");
  const document = parts(changeId, texts, kind);
  const result: NewTexts = { [kind]: joinDocument(setBody(document, body)) };
  if (result[kind] === texts[kind] || fix !== undefined) return result;
  if (!APPROVED.has(documentFields(document).status ?? "")) return result;
  return resetApprovals(changeId, texts, result);
}

/** Approves the specification and plan together, or the task list alone, on `date`. */
export function approve(changeId: string, texts: ChangeTexts, kinds: string[], date: string): NewTexts {
  const request = [...kinds].sort().join(" ");
  if (request === "plan spec") {
    for (const kind of ["spec", "plan"] as const) {
      const status = statusOf(changeId, texts, kind);
      if (status !== "draft")
        throw new CommandError(`cannot approve ${changeId} ${kind}: its status is ${status}, not draft`, "refused");
    }
    return {
      spec: joinDocument(withStatus(parts(changeId, texts, "spec"), "approved", date)),
      plan: joinDocument(withStatus(parts(changeId, texts, "plan"), "approved", date)),
    };
  }
  if (request === "tasks") {
    requireApprovedSpecAndPlan(changeId, texts, "approving the task list");
    if (texts.tasks === null) throw new CommandError(`${changeId} has no tasks`, "not-found");
    const status = statusOf(changeId, texts, "tasks");
    if (status !== "draft")
      throw new CommandError(`cannot approve ${changeId} tasks: its status is ${status}, not draft`, "refused");
    return { tasks: joinDocument(withStatus(parts(changeId, texts, "tasks"), "approved", date)) };
  }
  throw new CommandError("approve takes 'spec plan' together or 'tasks' alone", "usage");
}

/** Sets an approved specification to done when the plan and task list are approved. It keeps the approval date. */
export function markDone(changeId: string, texts: ChangeTexts): NewTexts {
  const missing = (["spec", "plan", "tasks"] as const).filter((kind) => statusOf(changeId, texts, kind) !== "approved");
  if (missing.length > 0) {
    throw new LogbookError("approval-order", `cannot mark ${changeId} done: ${missing.join(", ")} must be approved`, {
      change_id: changeId,
      documents: missing,
    });
  }
  return { spec: joinDocument(setField(parts(changeId, texts, "spec"), "status", "done")) };
}

/** The workflow fields that abandoning a change removes: its queue and claim. */
const QUEUE_AND_CLAIM_FIELDS = ["queued", "target-machine", "claimed-by"] as const;

/**
 * Abandons an open change with a one-line reason. It removes the approval
 * date and the queue and claim fields, and keeps the implementation fields.
 */
export function abandon(changeId: string, texts: ChangeTexts, reason: string | undefined): NewTexts {
  const line = requireOneLine("--reason", reason);
  requireOpen(changeId, texts, "abandon");
  let spec = withStatus(parts(changeId, texts, "spec"), "abandoned");
  const fields = documentFields(spec);
  for (const field of QUEUE_AND_CLAIM_FIELDS) {
    if (fields[field] !== undefined) spec = removeField(spec, field);
  }
  return { spec: joinDocument(setField(spec, "reason", line)) };
}

/** What a `record` commit names: the branch, the merge request, or the ticket alone. */
export type RecordKind = "branch" | "merge request" | "ticket";

/** The fields whose change alone gives the `branch` commit message. */
const BRANCH_FIELDS = new Set<ImplementationField>(["remote", "branch", "harness-type"]);

/**
 * Sets implementation fields and the ticket in the specification and keeps
 * its status and approval date. `merge request` names a change beyond
 * `remote`, `branch`, and `harness-type`; `ticket` names a change of the
 * ticket alone, and `ticket` in the result is the new ticket, or null when
 * it was removed, whenever it changed. The model, review request, and
 * ticket can be removed with their reserved values. Refuses invalid values
 * before any write.
 */
export function recordFields(
  changeId: string,
  texts: ChangeTexts,
  values: RecordValues,
): { texts: NewTexts; what: RecordKind; ticket?: string | null } {
  const given = IMPLEMENTATION_FIELDS.filter((field) => values[field] !== undefined);
  if (given.length === 0 && values.ticket === undefined) {
    throw new CommandError("record needs at least one implementation field or a ticket", "usage");
  }
  let spec = parts(changeId, texts, "spec");
  const before = documentFields(spec);
  const claimedBy = before["claimed-by"];
  if (values.ticket !== undefined && claimedBy !== undefined) {
    throw new CommandError(`cannot change the ticket of ${changeId}: it is claimed by ${claimedBy}`, "refused");
  }
  if (values.ticket !== undefined) spec = withTicket(spec, values.ticket);
  const ticket = documentFields(spec).ticket ?? null;
  const ticketChanged = ticket !== (before.ticket ?? null);
  const changed: ImplementationField[] = [];
  for (const field of given) {
    const raw = values[field]!;
    if (field === "harness-model") {
      if (raw === "none") {
        if (before[field] !== undefined) changed.push(field);
        spec = removeField(spec, field);
        continue;
      }
      const problem = harnessModelError(raw);
      if (problem !== null) throw new CommandError(problem, "usage");
    }
    if (field === "review-request" && raw !== "yes" && raw !== "no") {
      throw new CommandError("--review-request must be yes or no", "usage");
    }
    const value = field === "harness-model" || field === "review-request" ? raw : requireOneLine(`--${field}`, raw);
    if (field === "harness-type") {
      const problem = harnessTypeError(value);
      if (problem !== null) throw new CommandError(problem, "usage");
    }
    if (field === "review-request" && value === "no") {
      if (before[field] !== undefined) changed.push(field);
      spec = removeField(spec, field);
      continue;
    }
    if (before[field] !== value) changed.push(field);
    spec = setField(spec, field, value);
  }
  const what: RecordKind =
    changed.length === 0 && ticketChanged
      ? "ticket"
      : changed.every((field) => BRANCH_FIELDS.has(field))
        ? "branch"
        : "merge request";
  return { texts: { spec: joinDocument(spec) }, what, ...(ticketChanged ? { ticket } : {}) };
}

/** Sets the ticket after a form check, or removes it with `none`. It never looks up a tracker or a ticket key. */
function withTicket(spec: DocumentParts, ticket: string): DocumentParts {
  if (ticket === "none") return removeField(spec, "ticket");
  if (!TICKET.test(ticket)) throw new CommandError(TICKET_FORM, "usage");
  return setField(spec, "ticket", ticket);
}

/**
 * Replaces the prerequisites of an open change, or removes them without IDs.
 * Prerequisites are part of the change's meaning: on an approved
 * specification, every approval goes back to draft and the queue flag goes.
 */
export function setPrerequisites(changeId: string, texts: ChangeTexts, ids: string[]): NewTexts {
  requireOpen(changeId, texts, "set the prerequisites of");
  const spec = parts(changeId, texts, "spec");
  const updated = joinDocument(
    ids.length === 0
      ? removeField(spec, "prerequisites")
      : setField(spec, "prerequisites", ids.join(PREREQUISITE_SEPARATOR)),
  );
  if (updated === texts.spec || documentFields(spec).status !== "approved") return { spec: updated };
  return resetApprovals(changeId, texts, { spec: updated });
}

/** Queues an open, approved change for the watcher. It keeps every approval. */
export function queueChange(changeId: string, texts: ChangeTexts, targetMachine?: string): NewTexts {
  requireApprovedChange(changeId, texts, "queue");
  const spec = parts(changeId, texts, "spec");
  const before = documentFields(spec);
  const claimedBy = before["claimed-by"];
  if (claimedBy !== undefined && before["target-machine"] !== targetMachine) {
    throw new CommandError(`cannot change the target machine of ${changeId}: it is claimed by ${claimedBy}`, "refused");
  }
  let updated = setField(spec, "queued", "yes");
  updated =
    targetMachine === undefined
      ? removeField(updated, "target-machine")
      : setField(updated, "target-machine", targetMachine);
  return { spec: joinDocument(updated) };
}

/** Removes the queue flag and target machine unless the change is claimed. It keeps every approval. */
export function unqueueChange(changeId: string, texts: ChangeTexts): NewTexts {
  const spec = parts(changeId, texts, "spec");
  const machine = documentFields(spec)["claimed-by"];
  if (machine !== undefined)
    throw new CommandError(`cannot unqueue ${changeId}: it is claimed by ${machine}`, "refused");
  return { spec: joinDocument(removeField(removeField(spec, "queued"), "target-machine")) };
}

export type ClaimValues = { machine: string; remote?: string; branch?: string };

/**
 * Claims an open, approved change for a machine, with the remote and branch
 * when they are given. It keeps every approval. A claim by the same machine
 * with the same remote and branch changes nothing.
 */
export function claimChange(changeId: string, texts: ChangeTexts, values: ClaimValues): NewTexts {
  requireApprovedChange(changeId, texts, "claim");
  const machine = requireOneLine("--machine", values.machine);
  let spec = parts(changeId, texts, "spec");
  const before = documentFields(spec);
  const claimedBy = before["claimed-by"];
  if (claimedBy !== undefined && claimedBy !== machine) {
    throw new LogbookError("claim-held", `cannot claim ${changeId}: it is claimed by ${claimedBy}`, {
      change_id: changeId,
      claimed_by: claimedBy,
      machine,
    });
  }
  const remote = values.remote === undefined ? undefined : requireOneLine("--remote", values.remote);
  const branch = values.branch === undefined ? undefined : requireOneLine("--branch", values.branch);
  if (
    claimedBy !== undefined &&
    ((remote !== undefined && remote !== before.remote) || (branch !== undefined && branch !== before.branch))
  ) {
    const recorded = `remote ${before.remote ?? "(none)"} and branch ${before.branch ?? "(none)"}`;
    throw new LogbookError("claim-held", `cannot claim ${changeId}: ${machine} claimed it with ${recorded}`, {
      change_id: changeId,
      claimed_by: claimedBy,
      machine,
      remote: before.remote ?? null,
      branch: before.branch ?? null,
    });
  }
  spec = setField(spec, "claimed-by", machine);
  if (remote !== undefined) spec = setField(spec, "remote", remote);
  if (branch !== undefined) spec = setField(spec, "branch", branch);
  return { spec: joinDocument(spec) };
}

/** Removes the claim and keeps the implementation fields and every approval. */
export function releaseChange(changeId: string, texts: ChangeTexts): NewTexts {
  const spec = parts(changeId, texts, "spec");
  if (documentFields(spec)["claimed-by"] === undefined)
    throw new CommandError(`cannot release ${changeId}: it is not claimed`, "refused");
  return { spec: joinDocument(removeField(spec, "claimed-by")) };
}

/**
 * Rewrites the `prerequisites` entries that `mapping` names to their current
 * change IDs after a key change. It changes no other field and keeps every
 * status, approval, and workflow field, on any status, including done and
 * abandoned: the rewritten IDs name the same changes (Rule I). Returns no
 * text when no entry changes.
 */
export function rewritePrerequisites(
  changeId: string,
  texts: ChangeTexts,
  mapping: ReadonlyMap<string, string>,
): NewTexts {
  const spec = parts(changeId, texts, "spec");
  const value = documentFields(spec).prerequisites;
  if (value === undefined) return {};
  const entries = value.split(PREREQUISITE_SEPARATOR);
  const rewritten = entries.map((id) => mapping.get(id) ?? id);
  if (rewritten.every((id, index) => id === entries[index])) return {};
  return { spec: joinDocument(setField(spec, "prerequisites", rewritten.join(PREREQUISITE_SEPARATOR))) };
}
