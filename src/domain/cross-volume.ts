import { CHANGE_ID, changeIdTokens, changeLabel, DOCUMENTS, documentLabel, prerequisiteEntries } from "./change.ts";
import { splitDocument } from "./document.ts";
import { documentFrontmatter } from "./frontmatter.ts";
import { changeIdsOf, changeIndex, type ChangeIndex } from "./records.ts";
import type { DocumentRead, Snapshot } from "./snapshot.ts";

// A change names only changes in its own volume: the references that break this, for `checkLogbook`.

/**
 * A reference from an open change to a change in another volume, and its error.
 * `key` names the holding change folder, the document body or `prerequisites`,
 * and the referenced change folder, so it stays the same when an ID is renamed.
 */
export type CrossVolumeReference = { key: string; error: string };

/**
 * The references from each open change, one whose specification is draft or
 * approved, to a change in another registered volume: a current or former
 * change ID in a document body or in the prerequisites. One reference per
 * holding change, place, and referenced change. A text that names no change,
 * or more than one, is no reference; `checkLogbook` reports the latter.
 */
export function crossVolumeReferences(
  snapshot: Snapshot,
  index: ChangeIndex = changeIndex(snapshot),
): CrossVolumeReference[] {
  const references: CrossVolumeReference[] = [];
  for (const repository of snapshot.repositories) {
    for (const change of repository.changes) {
      const spec = documentFrontmatter("", change.documents.spec).values;
      if (spec?.status !== "draft" && spec?.status !== "approved") continue;
      const holder = `${repository.volume}:${changeLabel(repository.name, change.name)}`;
      const places: Array<{ place: string; label: string; ids: string[] }> = DOCUMENTS.map((kind) => ({
        place: kind,
        label: `${documentLabel(repository.name, change.name, kind)}: body`,
        ids: changeIdTokens(documentBody(change.documents[kind])),
      }));
      places.push({
        place: "prerequisites",
        label: `${documentLabel(repository.name, change.name, "spec")}: field prerequisites`,
        ids: [...new Set(prerequisiteEntries(spec.prerequisites))].filter((id) => CHANGE_ID.test(id)),
      });
      for (const { place, label, ids } of places) {
        // The IDs as written, by the referenced change folder.
        const written = new Map<string, { current: string; volume: string; ids: string[] }>();
        for (const id of ids) {
          const locations = index.get(id) ?? [];
          if (locations.length !== 1 || locations[0].repository.volume === repository.volume) continue;
          const target = locations[0];
          const folder = `${target.repository.volume}:${changeLabel(target.repository.name, target.change.name)}`;
          const entry = written.get(folder) ?? {
            current: changeIdsOf(target.repository, target.change)!.current,
            volume: target.repository.volume,
            ids: [],
          };
          entry.ids.push(id);
          written.set(folder, entry);
        }
        for (const [folder, { current, volume, ids: names }] of written) {
          const as =
            names.length === 1 && names[0] === current ? "" : ` (written ${names.map((id) => `'${id}'`).join(", ")})`;
          references.push({
            key: `${holder}|${place}|${folder}`,
            error: `volume '${repository.volume}': ${label} names change '${current}'${as} in volume '${volume}'; a change may name only changes in its own volume`,
          });
        }
      }
    }
  }
  return references;
}

/** The body of a document after its frontmatter, or nothing when it is missing, unreadable, or malformed. */
function documentBody(document: DocumentRead): string {
  if (document.type !== "text") return "";
  try {
    return splitDocument("", document.text).body;
  } catch {
    return "";
  }
}
