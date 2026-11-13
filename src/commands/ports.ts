import type { Snapshot } from "../domain/snapshot.ts";

/**
 * The change store: the Logbook root, `changes/` and whether it is a Git
 * repository, its repository and change folders with their entries and
 * document texts, and the root folders that `check` scans for the old layout.
 */
export interface ChangeStore {
  /** Reads the whole Logbook. Read errors become data in the snapshot. */
  load(): Promise<Snapshot>;
}
