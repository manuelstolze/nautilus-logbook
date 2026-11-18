import { documentFile } from "../domain/change.ts";
import { newChange } from "../domain/edits.ts";
import { newChangeMessage } from "../domain/messages.ts";
import { nextChangeId, requireKey, requireRepositoryId, requireSlug } from "../domain/records.ts";
import type { SyncSetting } from "./sync.ts";
import { runWrite, type WritePorts, type WriteResult } from "./write-flow.ts";

export type NewOptions = { key: string; repository: string; slug: string; title?: string; ticket?: string };

/** Creates the next change folder with a draft specification and plan from the templates. */
export async function createChange(ports: WritePorts, setting: SyncSetting, options: NewOptions): Promise<WriteResult> {
  const { key, repository, slug, title, ticket } = options;
  requireKey(key);
  requireRepositoryId(repository);
  requireSlug(slug);
  const texts = newChange(
    { spec: await ports.store.readTemplate("spec"), plan: await ports.store.readTemplate("plan") },
    title,
    ticket,
  );
  return runWrite(ports, setting, (snapshot) => {
    const changeId = nextChangeId(snapshot, key);
    const folder = `${changeId}-${slug}`;
    return {
      changeId,
      files: [
        { path: documentFile(repository, folder, "spec"), text: texts.spec },
        { path: documentFile(repository, folder, "plan"), text: texts.plan },
      ],
      message: newChangeMessage(changeId),
    };
  });
}
