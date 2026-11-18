import { documentFile } from "../domain/change.ts";
import { newChange } from "../domain/edits.ts";
import { newChangeMessage } from "../domain/messages.ts";
import { nextChangeId, requireKey, requireRepositoryId, requireRepositoryKey, requireSlug } from "../domain/records.ts";
import type { VolumePorts } from "./ports.ts";
import { loadSnapshot } from "./volume-set.ts";
import { selectRepositoryVolume } from "./volume-selection.ts";
import type { SyncSetting } from "./sync.ts";
import { runWrite, type WriteResult } from "./write-flow.ts";

export type NewOptions = { key: string; repository: string; slug: string; title?: string; ticket?: string; volume?: string };

/** Creates the next change in the selected or known repository's volume. */
export async function createChange(ports: VolumePorts, setting: SyncSetting, options: NewOptions): Promise<WriteResult> {
  const { key, repository, slug, title, ticket, volume: requestedVolume } = options;
  requireKey(key);
  requireRepositoryId(repository);
  requireSlug(slug);
  const snapshot = await loadSnapshot(ports);
  const volume = selectRepositoryVolume(snapshot, ports.volumes, repository, requestedVolume);
  requireRepositoryKey(snapshot, key, repository);
  const texts = newChange(
    { spec: await volume.store.readTemplate("spec"), plan: await volume.store.readTemplate("plan") },
    title,
    ticket,
  );
  return runWrite(
    ports,
    setting,
    (current) => {
      const changeId = nextChangeId(current, key);
      const folder = `${changeId}-${slug}`;
      return {
        changeId,
        files: [
          { path: documentFile(repository, folder, "spec"), text: texts.spec },
          { path: documentFile(repository, folder, "plan"), text: texts.plan },
        ],
        message: newChangeMessage(changeId),
      };
    },
    { volume: volume.name },
  );
}
