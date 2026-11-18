import { checkLogbook } from "../domain/validation.ts";
import type { VolumePorts } from "./ports.ts";
import { loadSnapshot } from "./volume-set.ts";

export type CheckResult = { exitCode: 0 | 1; ok: boolean; errors: string[]; warnings: string[] };

/** Validates all registered volumes. It fails with errors and passes with warnings only. */
export async function check(ports: VolumePorts): Promise<CheckResult> {
  const snapshot = await loadSnapshot(ports);
  const gitStatus = await Promise.all(ports.volumes.map((volume) => volume.git.isRepository()));
  const repositories = snapshot.volumes.map((volume) => ({
    ...volume,
    isGitRepository: gitStatus[ports.volumes.findIndex((entry) => entry.name === volume.name)] ?? volume.isGitRepository,
  }));
  const findings = checkLogbook({ ...snapshot, volumes: repositories });
  const ok = findings.errors.length === 0;
  return { exitCode: ok ? 0 : 1, ok, errors: findings.errors, warnings: findings.warnings };
}
