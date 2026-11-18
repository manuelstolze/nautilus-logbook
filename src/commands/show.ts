import type { ChangeRecord, DocumentKind, Frontmatter } from "../domain/change.ts";
import { CommandError } from "../domain/change.ts";
import { documentFields, splitDocument } from "../domain/document.ts";
import { changeTexts, findChange } from "../domain/records.ts";
import type { VolumePorts } from "./ports.ts";
import { loadSnapshot } from "./volume-set.ts";

export type ShowResult = { exitCode: 0; record: ChangeRecord };
export type ShowDocumentResult = {
  exitCode: 0;
  changeId: string;
  volume: string;
  document: DocumentKind;
  text: string;
  frontmatter: Frontmatter;
  body: string;
};

/** Shows one change by its change ID. Throws a CommandError for an invalid, unknown, or reused ID. */
export async function show(ports: VolumePorts, changeId: string): Promise<ShowResult> {
  return { exitCode: 0, record: findChange(await loadSnapshot(ports), changeId) };
}

/** Shows the text of one document of a change. A missing document is an error. */
export async function showDocument(
  ports: VolumePorts,
  changeId: string,
  document: DocumentKind,
): Promise<ShowDocumentResult> {
  const { record, texts } = changeTexts(await loadSnapshot(ports), changeId);
  const text = texts[document];
  if (text === null) throw new CommandError(`${record.id} has no ${document}`);
  const parts = splitDocument(record.documents[document].path, text);
  return { exitCode: 0, changeId: record.id, volume: record.volume, document, text, frontmatter: { ...documentFields(parts) }, body: parts.body };
}
