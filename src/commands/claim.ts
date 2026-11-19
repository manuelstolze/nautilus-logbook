import { LogbookError } from "../domain/errors.ts";
import { claimChange, type ClaimValues } from "../domain/edits.ts";
import { claimMessage } from "../domain/messages.ts";
import { changeTexts } from "../domain/records.ts";
import type { SyncSetting } from "./sync.ts";
import { documentFiles, runWrite, type WritePorts, type WriteResult } from "./write-flow.ts";

export type ClaimOptions = { changeId: string } & ClaimValues;

/**
 * Claims an approved change for a machine. With an upstream, the claim counts
 * only once it is pushed: it pulls and pushes strictly, checks the claim
 * again after a rebase, and a failed push removes the claim commit. Without an upstream, the local commit is the claim.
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
        // After a rebase, the commits from the remote may have changed the change, so the claim's rules apply again.
        verify: (rebased) => {
          const current = changeTexts(rebased, changeId);
          if (claimChange(current.record.id, current.texts, values).spec !== current.texts.spec) {
            throw new LogbookError("claim-raced", `cannot claim ${current.record.id}: the remote changed its claim`, {
              change_id: current.record.id,
              machine: values.machine.trim(),
            });
          }
        },
      };
    },
    { changeId, unreachable: "fail", undoOnPushFailure: { outcome: "no claim was made" } },
  );
}
