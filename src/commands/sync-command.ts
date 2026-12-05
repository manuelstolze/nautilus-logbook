import type { VolumePorts } from "./ports.ts";
import { emptyReport, pull, push, type SyncSetting } from "./sync.ts";
import { requireRepository, withLock } from "./write-flow.ts";

export type SyncOutcome = "pulled" | "pushed" | "pulled and pushed" | "nothing to do" | "no remote" | "off" | "failed";
export type VolumeSyncResult = { volume: string; outcome: SyncOutcome; pulled: boolean; pushed: boolean };
export type SyncResult = {
  exitCode: 0;
  outcome: SyncOutcome;
  pulled: boolean;
  pushed: boolean;
  volumes: VolumeSyncResult[];
  warnings: string[];
};

/** Syncs every registered volume and reports each result without stopping at one remote error. */
export async function sync(ports: VolumePorts, setting: SyncSetting): Promise<SyncResult> {
  const results: VolumeSyncResult[] = [];
  const warnings: string[] = [];
  for (const volume of ports.volumes) {
    const result = (outcome: SyncOutcome, pulled = false, pushed = false): VolumeSyncResult => ({
      volume: volume.name,
      outcome,
      pulled,
      pushed,
    });
    if (setting.type === "off") {
      results.push(result("off"));
      continue;
    }
    try {
      await requireRepository(volume);
      if ((await volume.git.upstream()) === null) {
        results.push(result("no remote"));
        continue;
      }
      const report = emptyReport();
      const scoped = { store: volume.store, git: volume.git, volume: volume.name, all: ports };
      await withLock(volume, async () => {
        await pull(scoped, report, "fail");
        await push(scoped, report, "fail");
      });
      const { pulled, pushed } = report;
      if (pulled && pushed) results.push(result("pulled and pushed", true, true));
      else if (pulled) results.push(result("pulled", true));
      else if (pushed) results.push(result("pushed", false, true));
      else results.push(result("nothing to do"));
    } catch (error) {
      // A failure in one volume is reported, and the other volumes still sync.
      const message = error instanceof Error ? error.message : String(error);
      warnings.push(`volume '${volume.name}': ${message}`);
      results.push(result("failed"));
    }
  }
  const pulled = results.some((result) => result.pulled);
  const pushed = results.some((result) => result.pushed);
  const outcome =
    setting.type === "off"
      ? "off"
      : results.length === 1
        ? results[0].outcome
        : results.some((result) => result.outcome === "failed")
          ? "failed"
          : pulled && pushed
            ? "pulled and pushed"
            : pulled
              ? "pulled"
              : pushed
                ? "pushed"
                : results.length === 0 || results.every((result) => result.outcome === "no remote")
                  ? "no remote"
                  : "nothing to do";
  return { exitCode: 0, outcome, pulled, pushed, volumes: results, warnings };
}
