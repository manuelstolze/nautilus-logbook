import { CHANGES_DIR } from "../domain/change.ts";
import type { ChangesGit } from "./ports.ts";
import { emptyReport, syncs, type SyncReport, type SyncSetting } from "./sync.ts";

/**
 * Pulls before `list`, `show`, `next`, and `check` when the remote was last
 * fetched longer ago than the interval. It only fast-forwards: it never
 * rebases or pushes, and otherwise reads the local state with a warning.
 */
export async function syncBeforeRead({ git }: { git: ChangesGit }, setting: SyncSetting): Promise<SyncReport> {
  const report = emptyReport();
  if (setting.type === "off" || !(await syncs(git, setting))) return report;
  const age = await git.secondsSinceFetch();
  if (age !== null && age < setting.seconds) return report;

  const local = "showing the local state";
  const fetched = await git.fetchRemote();
  if (fetched.type === "unreachable" || fetched.type === "timeout") {
    const reason = fetched.type === "timeout" ? "Git timed out" : fetched.message;
    report.warnings.push(`cannot reach the remote of ${CHANGES_DIR}/ (${reason}); ${local}`);
    return report;
  }
  if (fetched.type !== "ok") {
    report.warnings.push(`cannot get the remote of ${CHANGES_DIR}/; ${local}`);
    return report;
  }
  const forward = await git.pullFastForward();
  if (forward.type === "ok") report.pulled = forward.changed;
  else if (forward.type === "rejected") {
    report.warnings.push(`${CHANGES_DIR}/ and its remote have diverged; ${local}. Run logbook sync`);
  } else {
    const reason = forward.type === "failed" ? `: ${forward.message}` : "";
    report.warnings.push(`cannot pull into ${CHANGES_DIR}/${reason}; ${local}`);
  }
  return report;
}
