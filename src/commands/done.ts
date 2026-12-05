import { markDone } from "../domain/edits.ts";
import { doneMessage } from "../domain/messages.ts";
import { changeTexts } from "../domain/records.ts";
import type { SyncSetting } from "./sync.ts";
import { documentFiles, runWrite, type WritePorts, type WriteResult } from "./write-flow.ts";

/** Sets an approved change to done when its plan and task list are approved. */
export async function done(ports: WritePorts, setting: SyncSetting, changeId: string): Promise<WriteResult> {
  return runWrite(
    ports,
    setting,
    (snapshot) => {
      const { record, folder, texts } = changeTexts(snapshot, changeId);
      return {
        changeId: record.id,
        files: documentFiles(record.repository, folder, markDone(record.id, texts)),
        message: doneMessage(record.id),
      };
    },
    { changeId },
  );
}
