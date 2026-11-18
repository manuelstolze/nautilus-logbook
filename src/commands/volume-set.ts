import type { Snapshot } from "../domain/snapshot.ts";
import type { VolumePorts } from "./ports.ts";

/** Loads root checks once and merges the snapshots from all registered volumes. */
export async function loadSnapshot(ports: VolumePorts): Promise<Snapshot> {
  const root = await ports.rootStore.load();
  const volumes = await Promise.all(ports.volumes.map(({ store }) => store.load()));
  volumes.sort((left, right) => (left.volumes[0]?.name ?? "").localeCompare(right.volumes[0]?.name ?? ""));
  return {
    ...root,
    volumes: volumes.flatMap((snapshot) => snapshot.volumes),
    repositories: volumes.flatMap((snapshot) => snapshot.repositories),
  };
}
