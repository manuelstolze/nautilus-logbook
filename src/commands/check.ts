import { checkLogbook } from "../domain/validation.ts";
import type { VolumePorts } from "./ports.ts";
import { loadSnapshot } from "./volume-set.ts";

export type CheckResult = { exitCode: 0 | 3; ok: boolean; errors: string[]; warnings: string[] };

/** Validates all registered volumes. Errors are a refusal, exit code 3; warnings alone pass. */
export async function check(ports: VolumePorts): Promise<CheckResult> {
  const snapshot = await loadSnapshot(ports);
  const gitStatus = await Promise.all(ports.volumes.map((volume) => volume.git.isRepository()));
  const repositories = snapshot.volumes.map((volume) => ({
    ...volume,
    isGitRepository:
      gitStatus[ports.volumes.findIndex((entry) => entry.name === volume.name)] ?? volume.isGitRepository,
  }));
  const findings = checkLogbook({ ...snapshot, volumes: repositories });
  const ok = findings.errors.length === 0;
  return { exitCode: ok ? 0 : 3, ok, errors: findings.errors, warnings: findings.warnings };
}
