import type { ChangeRecord, DocumentKind, Frontmatter } from "../domain/change.ts";
import { CommandError } from "../domain/change.ts";
import { stripRemoteCredentials, type RemoteLocation } from "../domain/remote-location.ts";
import { documentFields, splitDocument } from "../domain/document.ts";
import { changeTexts, findChange } from "../domain/records.ts";
import type { VolumePorts } from "./ports.ts";
import { loadSnapshot } from "./volume-set.ts";

export type ShowResult = { exitCode: 0; record: ChangeRecord; remote_location: RemoteLocation | null };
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
  const record = findChange(await loadSnapshot(ports), changeId);
  const volume = ports.volumes.find((candidate) => candidate.name === record.volume);
  const publishedHead = volume === undefined ? null : await volume.git.publishedHead();
  const documentPath = (kind: DocumentKind) => {
    const document = record.documents[kind];
    return document.status === "missing" ? null : document.path;
  };
  const remote_location =
    publishedHead === null
      ? null
      : {
          remote: stripRemoteCredentials(publishedHead.remote),
          commit: publishedHead.commit,
          paths: {
            spec: documentPath("spec"),
            plan: documentPath("plan"),
            tasks: documentPath("tasks"),
          },
        };
  return { exitCode: 0, record, remote_location };
}

/** Shows the text of one document of a change. A missing document is an error. */
export async function showDocument(
  ports: VolumePorts,
  changeId: string,
  document: DocumentKind,
): Promise<ShowDocumentResult> {
  const { record, texts } = changeTexts(await loadSnapshot(ports), changeId);
  const text = texts[document];
  if (text === null) throw new CommandError(`${record.id} has no ${document}`, "not-found");
  const parts = splitDocument(record.documents[document].path, text);
  return {
    exitCode: 0,
    changeId: record.id,
    volume: record.volume,
    document,
    text,
    frontmatter: { ...documentFields(parts) },
    body: parts.body,
  };
}
