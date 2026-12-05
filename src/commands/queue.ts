import { queueChange, unqueueChange } from "../domain/edits.ts";
import { queueMessage, unqueueMessage } from "../domain/messages.ts";
import { changeTexts } from "../domain/records.ts";
import type { SyncSetting } from "./sync.ts";
import { documentFiles, runWrite, type WritePorts, type WriteResult } from "./write-flow.ts";

/** Queues an approved change for the watcher, optionally for a target machine. It keeps every approval. */
export async function queue(
  ports: WritePorts,
  setting: SyncSetting,
  changeId: string,
  targetMachine?: string,
): Promise<WriteResult> {
  return runWrite(
    ports,
    setting,
    (snapshot) => {
      const { record, folder, texts } = changeTexts(snapshot, changeId);
      return {
        changeId: record.id,
        files: documentFiles(record.repository, folder, queueChange(record.id, texts, targetMachine)),
        message: queueMessage(record.id, targetMachine),
      };
    },
    { changeId },
  );
}

/** Removes the queue flag of a change that is not claimed. It keeps every approval. */
export async function unqueue(ports: WritePorts, setting: SyncSetting, changeId: string): Promise<WriteResult> {
  return runWrite(
    ports,
    setting,
    (snapshot) => {
      const { record, folder, texts } = changeTexts(snapshot, changeId);
      return {
        changeId: record.id,
        files: documentFiles(record.repository, folder, unqueueChange(record.id, texts)),
        message: unqueueMessage(record.id),
      };
    },
    { changeId },
  );
}
