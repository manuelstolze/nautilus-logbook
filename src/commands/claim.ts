import { claimChange, type ClaimValues } from "../domain/edits.ts";
import { claimMessage } from "../domain/messages.ts";
import { changeTexts } from "../domain/records.ts";
import type { SyncSetting } from "./sync.ts";
import { documentFiles, runWrite, type WritePorts, type WriteResult } from "./write-flow.ts";

export type ClaimOptions = { changeId: string } & ClaimValues;

/**
 * Claims an approved change for a machine. With an upstream, the claim counts
 * only once it is pushed: it pulls and pushes strictly, and a failed push
 * removes the claim commit. Without an upstream, the local commit is the claim.
 */
export async function claim(ports: WritePorts, setting: SyncSetting, options: ClaimOptions): Promise<WriteResult> {
  const { changeId, ...values } = options;
  return runWrite(
    ports,
    setting,
    (snapshot) => {
      const { record, folder, texts } = changeTexts(snapshot, changeId);
      return {
        changeId: record.id,
        files: documentFiles(record.repository, folder, claimChange(record.id, texts, values)),
        message: claimMessage(record.id, values.machine.trim()),
      };
    },
    { unreachable: "fail", undoOnPushFailure: "no claim was made" },
  );
}
