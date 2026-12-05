import { recordFields, type ImplementationValues } from "../domain/edits.ts";
import { recordMessage } from "../domain/messages.ts";
import { changeTexts } from "../domain/records.ts";
import type { SyncSetting } from "./sync.ts";
import { documentFiles, runWrite, type WritePorts, type WriteResult } from "./write-flow.ts";

/** Records implementation fields in the specification. It keeps the status and approval date. */
export async function record(
  ports: WritePorts,
  setting: SyncSetting,
  options: { changeId: string; values: ImplementationValues },
): Promise<WriteResult> {
  return runWrite(
    ports,
    setting,
    (snapshot) => {
      const change = changeTexts(snapshot, options.changeId);
      const { texts, what } = recordFields(change.record.id, change.texts, options.values);
      return {
        changeId: change.record.id,
        files: documentFiles(change.record.repository, change.folder, texts),
        message: recordMessage(change.record.id, what),
      };
    },
    { changeId: options.changeId },
  );
}
