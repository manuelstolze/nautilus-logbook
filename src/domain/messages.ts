import type { DocumentKind } from "./change.ts";

// The commit messages of the write commands in a volume.

export function newChangeMessage(changeId: string): string {
  return `📝 docs(logbook): draft ${changeId} spec and plan`;
}

export function draftMessage(changeId: string, kind: DocumentKind): string {
  return `📝 docs(logbook): draft ${changeId} ${kind}`;
}

export function fixMessage(changeId: string, kind: DocumentKind, what: string): string {
  return `✏️ fix(logbook): ${what} in ${changeId} ${kind}`;
}

export function approveMessage(changeId: string, kinds: "spec plan" | "tasks"): string {
  return `📝 docs(logbook): approve ${changeId} ${kinds === "spec plan" ? "spec and plan" : "tasks"}`;
}

export function doneMessage(changeId: string): string {
  return `✅ chore(logbook): mark ${changeId} done`;
}

export function abandonMessage(changeId: string): string {
  return `🚫 chore(logbook): abandon ${changeId}`;
}

/**
 * Names the branch or merge request that `record` changed, or the ticket
 * alone. `ticket` is the new ticket, or null when it was removed, when it
 * changed with other fields.
 */
export function recordMessage(
  changeId: string,
  what: "branch" | "merge request" | "ticket",
  ticket?: string | null,
): string {
  if (what === "ticket") {
    return ticket
      ? `🔗 chore(logbook): record ticket ${ticket} for ${changeId}`
      : `🔗 chore(logbook): remove ticket from ${changeId}`;
  }
  const base = `🔗 chore(logbook): record ${changeId} ${what}`;
  if (ticket === undefined) return base;
  return ticket === null ? `${base} and remove ticket` : `${base} and ticket ${ticket}`;
}

export function prerequisitesMessage(changeId: string): string {
  return `📝 docs(logbook): set ${changeId} prerequisites`;
}

export function queueMessage(changeId: string, targetMachine?: string): string {
  return targetMachine === undefined
    ? `🔧 chore(logbook): queue ${changeId}`
    : `🔧 chore(logbook): queue ${changeId} for ${targetMachine}`;
}

export function unqueueMessage(changeId: string): string {
  return `🔧 chore(logbook): unqueue ${changeId}`;
}

export function claimMessage(changeId: string, machine: string): string {
  return `🔧 chore(logbook): claim ${changeId} on ${machine}`;
}

export function releaseMessage(changeId: string): string {
  return `🔧 chore(logbook): release ${changeId} claim`;
}

export function keyRecordMessage(key: string, repository: string): string {
  return `🔧 chore(logbook): record key ${key} for ${repository}`;
}

export function keyChangeMessage(oldKey: string, newKey: string, repository: string): string {
  return `🔧 chore(logbook): change key ${oldKey} to ${newKey} for ${repository}`;
}

export function rewritePrerequisitesMessage(oldKey: string, newKey: string): string {
  return `📝 docs(logbook): rewrite prerequisites for ${oldKey} → ${newKey}`;
}
