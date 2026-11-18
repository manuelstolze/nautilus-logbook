import { setPrerequisites } from "../domain/edits.ts";
import { prerequisitesMessage } from "../domain/messages.ts";
import { changeTexts } from "../domain/records.ts";
import type { SyncSetting } from "./sync.ts";
import { documentFiles, runWrite, type WritePorts, type WriteResult } from "./write-flow.ts";

/** Replaces the prerequisites of a change, or removes them without IDs. An approved change goes back to draft. */
export async function prerequisites(
  ports: WritePorts,
  setting: SyncSetting,
  options: { changeId: string; prerequisites: string[] },
): Promise<WriteResult> {
  return runWrite(ports, setting, (snapshot) => {
    const { record, folder, texts } = changeTexts(snapshot, options.changeId);
    return {
      changeId: record.id,
      files: documentFiles(record.repository, folder, setPrerequisites(record.id, texts, options.prerequisites)),
      message: prerequisitesMessage(record.id),
    };
  }, { changeId: options.changeId });
}
