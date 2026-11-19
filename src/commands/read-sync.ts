import type { VolumePorts } from "./ports.ts";
import { emptyReport, syncs, type SyncReport, type SyncSetting } from "./sync.ts";

/** Pulls each registered volume when its remote was last fetched beyond the interval. */
export async function syncBeforeRead(ports: VolumePorts, setting: SyncSetting): Promise<SyncReport> {
  const report = emptyReport();
  if (setting.type === "off") return report;
  for (const volume of ports.volumes) {
    if (!(await syncs(volume.git, setting))) continue;
    const age = await volume.git.secondsSinceFetch();
    if (age !== null && age < setting.seconds) continue;

    const local = "showing the local state";
    const fetched = await volume.git.fetchRemote();
    if (fetched.type === "unreachable" || fetched.type === "timeout") {
      const reason = fetched.type === "timeout" ? "Git timed out" : fetched.message;
      report.warnings.push(`cannot reach the remote of volume '${volume.name}' (${reason}); ${local}`);
      continue;
    }
    if (fetched.type !== "ok") {
      report.warnings.push(`cannot get the remote of volume '${volume.name}'; ${local}`);
      continue;
    }
    const lock = await volume.git.lock(0);
    if (lock.type === "locked") continue;
    try {
      const forward = await volume.git.pullFastForward();
      if (forward.type === "ok") report.pulled ||= forward.changed;
      else if (forward.type === "rejected") {
        report.warnings.push(`volume '${volume.name}' and its remote have diverged; ${local}. Run logbook sync`);
      } else {
        const reason = forward.type === "failed" ? `: ${forward.message}` : "";
        report.warnings.push(`cannot pull into volume '${volume.name}'${reason}; ${local}`);
      }
    } finally {
      await lock.release();
    }
  }
  return report;
}
