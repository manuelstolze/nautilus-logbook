import { approve as approveDocuments } from "../domain/edits.ts";
import { approveMessage } from "../domain/messages.ts";
import { changeTexts } from "../domain/records.ts";
import type { SyncSetting } from "./sync.ts";
import { documentFiles, runWrite, type WritePorts, type WriteResult } from "./write-flow.ts";

export type ApproveOptions = { changeId: string; documents: string[]; date: string };

/**
 * Approves the specification and plan together, or the task list. Running it
 * states that the change owner approved; the command cannot check that.
 */
export async function approve(ports: WritePorts, setting: SyncSetting, options: ApproveOptions): Promise<WriteResult> {
  return runWrite(
    ports,
    setting,
    (snapshot) => {
      const { record, folder, texts } = changeTexts(snapshot, options.changeId);
      const approved = approveDocuments(record.id, texts, options.documents, options.date);
      return {
        changeId: record.id,
        files: documentFiles(record.repository, folder, approved),
        message: approveMessage(record.id, approved.tasks === undefined ? "spec plan" : "tasks"),
      };
    },
    { changeId: options.changeId },
  );
}
