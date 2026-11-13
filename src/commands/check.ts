import { checkLogbook } from "../domain/validation.ts";
import type { ChangeStore } from "./ports.ts";

export type CheckResult = { exitCode: 0 | 1; ok: boolean; errors: string[]; warnings: string[] };

/** Validates the Logbook. It fails with errors and passes with warnings only. */
export async function check({ store }: { store: ChangeStore }): Promise<CheckResult> {
  const { errors, warnings } = checkLogbook(await store.load());
  const ok = errors.length === 0;
  return { exitCode: ok ? 0 : 1, ok, errors, warnings };
}
