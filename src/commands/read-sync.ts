import { documentFile, DOCUMENTS } from "../domain/change.ts";
import type { VolumePorts } from "./ports.ts";
import { loadSnapshot } from "./volume-set.ts";
import { emptyReport, push, rebaseAndCheck, syncs, type SyncReport, type SyncSetting } from "./sync.ts";

function failureWarning(volume: string, error: unknown): string {
  const reason = error instanceof Error ? error.message : String(error);
  return reason.includes(`volume '${volume}'`) ? reason : `cannot sync volume '${volume}': ${reason}`;
}

/** Pulls and pushes each registered volume when its remote is due for a read sync. */
export async function syncBeforeRead(ports: VolumePorts, setting: SyncSetting): Promise<SyncReport> {
  const report = emptyReport();
  if (setting.type === "off") return report;
  for (const volume of ports.volumes) {
    try {
      if (!(await syncs(volume.git, setting))) continue;
      const age = await volume.git.secondsSinceFetch();
      if (age !== null && age < setting.seconds) continue;

      const local = "showing the local state";
      const staysLocal = "the commit stays local until a later read can push it";
      const fetched = await volume.git.fetchRemote();
      if (fetched.type === "unreachable" || fetched.type === "timeout") {
        const reason = fetched.type === "timeout" ? "Git timed out" : fetched.message;
        report.warnings.push(`cannot reach the remote of volume '${volume.name}' (${reason}); ${local}; ${staysLocal}`);
        continue;
      }
      if (fetched.type !== "ok") {
        const reason = fetched.type === "failed" ? ` (${fetched.message})` : ` (${fetched.type})`;
        report.warnings.push(`cannot get the remote of volume '${volume.name}'${reason}; ${local}; ${staysLocal}`);
        continue;
      }
      const lock = await volume.git.lock(0);
      if (lock.type === "locked") continue;
      try {
        const scoped = { store: volume.store, git: volume.git, volume: volume.name, all: ports };
        const snapshot = await loadSnapshot(ports);
        const paths = snapshot.repositories
          .filter((repository) => repository.volume === volume.name)
          .flatMap((repository) =>
            repository.changes.flatMap((change) =>
              DOCUMENTS.map((document) => documentFile(repository.name, change.name, document)),
            ),
          );
        const dirty = await volume.git.isDirty(paths);
        const forward = await volume.git.pullFastForward();
        if (forward.type === "ok") report.pulled ||= forward.changed;
        else if (forward.type === "rejected" && dirty.length === 0) {
          await rebaseAndCheck(scoped);
          report.pulled = true;
        } else if (forward.type !== "rejected") {
          const reason = forward.type === "failed" || forward.type === "unreachable" ? `: ${forward.message}` : "";
          report.warnings.push(`cannot pull into volume '${volume.name}'${reason}; ${local}`);
        }
        if (dirty.length > 0) {
          report.warnings.push(`volume '${volume.name}' has uncommitted edits; ${local}`);
          continue;
        }
        const counts = await volume.git.aheadBehind();
        if (counts !== null && counts.ahead > 0) {
          await push(scoped, report, "warn", undefined, staysLocal);
        }
      } finally {
        await lock.release();
      }
    } catch (error) {
      // A read never fails on sync: any failure becomes a warning.
      report.warnings.push(failureWarning(volume.name, error));
    }
  }
  return report;
}
