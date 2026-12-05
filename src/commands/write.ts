import type { DocumentKind } from "../domain/change.ts";
import { writeBody } from "../domain/edits.ts";
import { splitDocument } from "../domain/document.ts";
import { draftMessage, fixMessage } from "../domain/messages.ts";
import { changeTexts } from "../domain/records.ts";
import { taskWarnings } from "../domain/task-warnings.ts";
import type { SyncSetting } from "./sync.ts";
import { documentFiles, runWrite, type WritePorts, type WriteResult } from "./write-flow.ts";

export type WriteOptions = { changeId: string; document: DocumentKind; body: string; fix?: string };

/** The body of the plan, or an empty text when the plan is missing or unreadable. */
function planBody(plan: string | null): string {
  if (plan === null) return "";
  try {
    return splitDocument("plan.md", plan).body;
  } catch {
    return "";
  }
}

/** Replaces a document's body. Without `fix`, an approved change goes back to draft. */
export async function writeDocument(
  ports: WritePorts,
  setting: SyncSetting,
  options: WriteOptions,
): Promise<WriteResult> {
  const { document, body, fix } = options;
  return runWrite(
    ports,
    setting,
    (snapshot) => {
      const { record, folder, texts } = changeTexts(snapshot, options.changeId);
      return {
        changeId: record.id,
        files: documentFiles(record.repository, folder, writeBody(record.id, texts, document, body, fix)),
        warnings: document === "tasks" ? taskWarnings(body, planBody(texts.plan)) : [],
        message: fix === undefined ? draftMessage(record.id, document) : fixMessage(record.id, document, fix.trim()),
      };
    },
    { changeId: options.changeId },
  );
}
