import { CHANGE_NAME } from "../domain/change.ts";
import { LogbookError } from "../domain/errors.ts";
import type { SyncSetting } from "./sync.ts";
import type { ChangesGit, ChangeStore, VolumeRegistration, VolumeRegistry } from "./ports.ts";

export type InitVolumePorts = { registry: VolumeRegistry; openGit(path: string): ChangesGit };
export type InitVolumeResult = { exitCode: 0; name: string };
export type CloneVolumeResult = { exitCode: 0; name: string };

/** Registers a volume and initializes Git only when the folder is not already a repository. */
export async function initVolume(
  ports: InitVolumePorts,
  name: string,
  path: string,
  remote?: string,
): Promise<InitVolumeResult> {
  if (remote === undefined) {
    // The registry throws typed errors for an invalid or taken name or path.
    const registration: VolumeRegistration = await ports.registry.register(name, path);
    const git = ports.openGit(registration.path);
    if (!(await git.isRepository())) {
      try {
        await git.init();
      } catch (error) {
        throw new Error(`cannot initialize volume '${name}' as a Git repository`, { cause: error });
      }
    }
    return { exitCode: 0, name };
  }

  const registration = await ports.registry.validate(name, path);
  const git = ports.openGit(registration.path);
  const remoteState = await git.remoteHasCommits(remote);
  if (remoteState.type === "failed") {
    const code =
      remoteState.reason === "unreachable" || remoteState.reason === "timeout" ? "remote-unreachable" : "external";
    throw new LogbookError(code, `cannot check the remote for volume '${name}': ${remoteState.message}`);
  }
  if (remoteState.hasCommits) {
    throw new LogbookError(
      "remote-has-commits",
      `the remote for volume '${name}' already has commits; use logbook clone`,
    );
  }

  const isRepository = await git.isRepository();
  if (isRepository) {
    const origin = await git.origin();
    if (origin.type === "failed")
      throw new LogbookError("external", `cannot read the origin for volume '${name}': ${origin.message}`);
    if (origin.remote !== null && origin.remote !== remote) {
      throw new LogbookError("remote-mismatch", `volume '${name}' already has a different origin`);
    }
  }

  await ports.registry.register(name, registration.path);
  try {
    if (!isRepository) await git.init();

    const origin = await git.setRemote(remote);
    if (origin.type !== "ok") {
      if (origin.type === "different-origin")
        throw new LogbookError("remote-mismatch", `volume '${name}' already has a different origin`);
      throw new LogbookError("external", `cannot set the remote for volume '${name}': ${origin.message}`);
    }
    const initialCommit = await git.commitEmpty("🔧 chore(logbook): initialize volume");
    if (initialCommit.type !== "ok")
      throw new LogbookError(
        "external",
        `cannot make an initial commit for volume '${name}': ${initialCommit.message}`,
      );
    const pushed = await git.pushUpstream();
    if (pushed.type !== "ok") {
      const reason = "message" in pushed ? pushed.message : pushed.type;
      throw new LogbookError("external", `cannot push the initial commit for volume '${name}': ${reason}`);
    }
  } catch (error) {
    const cleanupErrors: string[] = [];
    const rollback = await git.rollbackInit();
    if (rollback.type !== "ok")
      cleanupErrors.push(`Git cleanup failed: ${"message" in rollback ? rollback.message : rollback.type}`);
    try {
      await ports.registry.unregister(name, registration.path);
    } catch (unregisterError) {
      cleanupErrors.push(
        `registry cleanup failed: ${unregisterError instanceof Error ? unregisterError.message : String(unregisterError)}`,
      );
    }
    if (cleanupErrors.length > 0) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new LogbookError("external", `cannot initialize volume '${name}': ${reason}; ${cleanupErrors.join("; ")}`);
    }
    throw error;
  }
  return { exitCode: 0, name };
}

/** Clones a remote first, then registers the completed volume. */
export async function cloneVolume(
  ports: InitVolumePorts,
  name: string,
  path: string,
  remote: string,
): Promise<CloneVolumeResult> {
  const registration = await ports.registry.validate(name, path);
  const git = ports.openGit(registration.path);
  const cloned = await git.clone(remote);
  if (cloned.type !== "ok") {
    if (cloned.type === "not-empty") {
      throw new LogbookError("volume-not-empty", `cannot clone volume '${name}': target path is not empty`);
    }
    if (cloned.type === "unreachable")
      throw new LogbookError("remote-unreachable", `cannot clone volume '${name}': ${cloned.message}`);
    const reason = "message" in cloned ? cloned.message : cloned.type;
    throw new LogbookError("external", `cannot clone volume '${name}': ${reason}`);
  }

  try {
    await ports.registry.register(name, registration.path);
  } catch (error) {
    const rollback = await git.rollbackClone();
    if (rollback.type !== "ok") {
      const reason = "message" in rollback ? rollback.message : rollback.type;
      throw new LogbookError(
        "external",
        `could not register volume '${name}' and could not remove its clone: ${reason}`,
        { cause: error instanceof Error ? error.message : String(error) },
      );
    }
    throw error;
  }
  return { exitCode: 0, name };
}

export type VolumeSyncState = "synced" | "ahead" | "behind" | "diverged" | "off" | "none";
export type VolumeSummary = {
  name: string;
  repositories: number;
  changes: number;
  is_git_repository: boolean;
  has_upstream: boolean;
  sync: {
    state: VolumeSyncState;
    ahead: number | null;
    behind: number | null;
    last_fetch_seconds_ago: number | null;
  };
  inside_logbook_root: boolean;
};
export type ListVolumesPorts = {
  registry: VolumeRegistry;
  setting: SyncSetting;
  openVolume(name: string, path: string): { store: ChangeStore; git: ChangesGit };
};
export type ListVolumesResult = { exitCode: 0; volumes: VolumeSummary[] };

/** Lists registered volumes without exposing their paths. */
export async function listVolumes(ports: ListVolumesPorts): Promise<ListVolumesResult> {
  const registrations: VolumeRegistration[] = await ports.registry.list();
  const volumes = await Promise.all(
    registrations.map(async ({ name, path, insideRoot }) => {
      const { store, git } = ports.openVolume(name, path);
      const snapshot = await store.load();
      const repositories = snapshot.repositories.filter((repository) => repository.volume === name);
      const isGitRepository = await git.isRepository();
      const upstream = await git.upstream();
      const counts = upstream === null ? null : await git.aheadBehind();
      const lastFetchSecondsAgo = upstream === null ? null : await git.secondsSinceFetch();
      let state: VolumeSyncState;
      if (upstream === null) state = "none";
      else if (ports.setting.type === "off") state = "off";
      else if (counts === null) throw new Error(`volume '${name}' has an upstream but no ahead/behind counts`);
      else if (counts.ahead === 0 && counts.behind === 0) state = "synced";
      else if (counts.ahead > 0 && counts.behind === 0) state = "ahead";
      else if (counts.ahead === 0 && counts.behind > 0) state = "behind";
      else state = "diverged";
      return {
        name,
        repositories: repositories.length,
        changes: repositories.reduce(
          (count, repository) => count + repository.changes.filter((change) => CHANGE_NAME.test(change.name)).length,
          0,
        ),
        is_git_repository: isGitRepository,
        has_upstream: upstream !== null,
        sync: {
          state,
          ahead: counts?.ahead ?? null,
          behind: counts?.behind ?? null,
          last_fetch_seconds_ago: lastFetchSecondsAgo,
        },
        inside_logbook_root: insideRoot,
      };
    }),
  );
  return { exitCode: 0, volumes };
}
