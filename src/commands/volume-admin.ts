import { CHANGE_NAME, CommandError } from "../domain/change.ts";
import type { ChangesGit, ChangeStore, VolumeRegistration, VolumeRegistry } from "./ports.ts";

export type InitVolumePorts = { registry: VolumeRegistry; openGit(path: string): ChangesGit };
export type InitVolumeResult = { exitCode: 0; name: string };

/** Registers a volume and initializes Git only when the folder is not already a repository. */
export async function initVolume(
  ports: InitVolumePorts,
  name: string,
  path?: string,
): Promise<InitVolumeResult> {
  let registration: VolumeRegistration;
  try {
    registration = await ports.registry.register(name, path);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/^(invalid volume name|volume name |path is already registered)/.test(message)) throw new CommandError(message);
    throw error;
  }
  const git = ports.openGit(registration.path);
  if (!(await git.isRepository())) {
    try {
      await git.init();
    } catch {
      throw new Error(`cannot initialize volume '${name}' as a Git repository`);
    }
  }
  return { exitCode: 0, name };
}

export type VolumeSummary = {
  name: string;
  repositories: number;
  changes: number;
  is_git_repository: boolean;
  has_upstream: boolean;
};
export type ListVolumesPorts = {
  registry: VolumeRegistry;
  openVolume(name: string, path: string): { store: ChangeStore; git: ChangesGit };
};
export type ListVolumesResult = { exitCode: 0; volumes: VolumeSummary[] };

/** Lists registered volumes without exposing their paths. */
export async function listVolumes(ports: ListVolumesPorts): Promise<ListVolumesResult> {
  const registrations: VolumeRegistration[] = await ports.registry.list();
  const volumes = await Promise.all(registrations.map(async ({ name, path }) => {
    const { store, git } = ports.openVolume(name, path);
    const snapshot = await store.load();
    const repositories = snapshot.repositories.filter((repository) => repository.volume === name);
    return {
      name,
      repositories: repositories.length,
      changes: repositories.reduce((count, repository) => count + repository.changes.filter((change) => CHANGE_NAME.test(change.name)).length, 0),
      is_git_repository: await git.isRepository(),
      has_upstream: (await git.upstream()) !== null,
    };
  }));
  return { exitCode: 0, volumes };
}
