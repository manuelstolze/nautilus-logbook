import { CommandError } from "../domain/change.ts";
import { LogbookError } from "../domain/errors.ts";
import type { Snapshot } from "../domain/snapshot.ts";
import { SETUP_HINT } from "../domain/validation.ts";
import type { Volume } from "./ports.ts";

/** Selects a new target repository's volume, preserving the volume of known repositories. */
export function selectRepositoryVolume(
  snapshot: Snapshot,
  volumes: Volume[],
  repository: string,
  requested?: string,
): Volume {
  const selected = requested === undefined ? undefined : volumes.find((volume) => volume.name === requested);
  if (requested !== undefined && selected === undefined) {
    throw new LogbookError("volume-not-found", `unknown volume '${requested}'`, { volume: requested });
  }
  const known = [
    ...new Set(snapshot.repositories.filter((folder) => folder.name === repository).map((folder) => folder.volume)),
  ];
  if (known.length > 1) {
    throw new CommandError(
      `repository '${repository}' has folders in more than one volume: ${known.sort().join(", ")}`,
      "refused",
    );
  }
  if (known.length === 1) {
    if (selected !== undefined && selected.name !== known[0]) {
      throw new CommandError(
        `repository '${repository}' belongs to volume '${known[0]}', not '${selected.name}'`,
        "refused",
      );
    }
    const volume = volumes.find((candidate) => candidate.name === known[0]);
    if (!volume)
      throw new LogbookError("volume-not-found", `volume '${known[0]}' is not registered`, { volume: known[0] });
    return volume;
  }
  if (selected !== undefined) return selected;
  if (volumes.length === 1) return volumes[0];
  if (volumes.length === 0) throw new CommandError(`no volumes are registered. ${SETUP_HINT}`, "not-found");
  throw new CommandError(
    `choose a volume with --volume; registered volumes: ${volumes.map(({ name }) => name).join(", ")}`,
    "usage",
  );
}
