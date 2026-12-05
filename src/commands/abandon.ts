import { abandon as abandonChange } from "../domain/edits.ts";
import { abandonMessage } from "../domain/messages.ts";
import { changeTexts } from "../domain/records.ts";
import type { SyncSetting } from "./sync.ts";
import { documentFiles, runWrite, type WritePorts, type WriteResult } from "./write-flow.ts";

/** Abandons an open change with a one-line reason and clears its queue and claim. */
export async function abandon(
  ports: WritePorts,
  setting: SyncSetting,
  options: { changeId: string; reason?: string },
): Promise<WriteResult> {
  return runWrite(
    ports,
    setting,
    (snapshot) => {
      const { record, folder, texts } = changeTexts(snapshot, options.changeId);
      return {
        changeId: record.id,
        files: documentFiles(record.repository, folder, abandonChange(record.id, texts, options.reason)),
        message: abandonMessage(record.id),
      };
    },
    { changeId: options.changeId },
  );
}
