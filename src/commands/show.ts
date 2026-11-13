import type { ChangeRecord } from "../domain/change.ts";
import { findChange } from "../domain/records.ts";
import type { ChangeStore } from "./ports.ts";

export type ShowResult = { exitCode: 0; record: ChangeRecord };

/** Shows one change by its change ID. Throws a CommandError for an invalid, unknown, or reused ID. */
export async function show({ store }: { store: ChangeStore }, changeId: string): Promise<ShowResult> {
  return { exitCode: 0, record: findChange(await store.load(), changeId) };
}
