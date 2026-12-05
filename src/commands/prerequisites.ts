import { setPrerequisites } from "../domain/edits.ts";
import { prerequisitesMessage } from "../domain/messages.ts";
import { changeIndex, changeTexts, currentChangeId } from "../domain/records.ts";
import type { SyncSetting } from "./sync.ts";
import { documentFiles, runWrite, type WritePorts, type WriteResult } from "./write-flow.ts";

/**
 * Replaces the prerequisites of a change, or removes them without IDs. An
 * approved change goes back to draft. A former ID is recorded as its change's
 * current ID.
 */
export async function prerequisites(
  ports: WritePorts,
  setting: SyncSetting,
  options: { changeId: string; prerequisites: string[] },
): Promise<WriteResult> {
  return runWrite(
    ports,
    setting,
    (snapshot) => {
      const { record, folder, texts } = changeTexts(snapshot, options.changeId);
      const index = changeIndex(snapshot);
      const ids = options.prerequisites.map((id) => currentChangeId(snapshot, id, index));
      return {
        changeId: record.id,
        files: documentFiles(record.repository, folder, setPrerequisites(record.id, texts, ids)),
        message: prerequisitesMessage(record.id),
      };
    },
    { changeId: options.changeId },
  );
}
