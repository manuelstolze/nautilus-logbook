import type { ChangeStore, ChangesGit, VolumePorts } from "../../src/commands/ports.ts";
import { FakeGit } from "./fake-git.ts";
import { MemoryStore } from "./memory-store.ts";

/** Builds a one-volume port set for tests that focus on one volume. */
export function oneVolume(store: ChangeStore, git?: ChangesGit, name = "private"): VolumePorts {
  const adapter = git ?? new FakeGit();
  if (git === undefined && store instanceof MemoryStore && adapter instanceof FakeGit) {
    adapter.repository = store.changesIsGitRepository;
  }
  return { rootStore: store, volumes: [{ name, store, git: adapter }] };
}
