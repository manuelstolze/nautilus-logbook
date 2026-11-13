import type { ChangeRecord } from "../domain/change.ts";
import { listChanges, type ListFilters } from "../domain/records.ts";
import type { ChangeStore } from "./ports.ts";

export type ListResult = { exitCode: 0; records: ChangeRecord[] };

/** Lists the changes, optionally of one repository and with a document in one status. */
export async function list({ store }: { store: ChangeStore }, filters: ListFilters = {}): Promise<ListResult> {
  return { exitCode: 0, records: listChanges(await store.load(), filters) };
}
