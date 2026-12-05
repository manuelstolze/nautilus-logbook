import { releaseChange } from "../domain/edits.ts";
import { releaseMessage } from "../domain/messages.ts";
import { changeTexts } from "../domain/records.ts";
import type { SyncSetting } from "./sync.ts";
import { documentFiles, runWrite, type WritePorts, type WriteResult } from "./write-flow.ts";

/** Removes the claim of a change. It keeps the implementation fields and every approval. */
export async function release(ports: WritePorts, setting: SyncSetting, changeId: string): Promise<WriteResult> {
  return runWrite(
    ports,
    setting,
    (snapshot) => {
      const { record, folder, texts } = changeTexts(snapshot, changeId);
      return {
        changeId: record.id,
        files: documentFiles(record.repository, folder, releaseChange(record.id, texts)),
        message: releaseMessage(record.id),
      };
    },
    { changeId },
  );
}
