import { KEY_NAME, type Frontmatter } from "./change.ts";
import type { DocumentRead } from "./snapshot.ts";

export type FrontmatterResult = { values: Frontmatter | null; errors: string[] };

/** Parses the `key: value` frontmatter of a document's text. `label` names the document in messages. */
export function parseFrontmatter(label: string, text: string): FrontmatterResult {
  const lines = text.split(/\r?\n/);
  if (lines[0] !== "---") {
    return { values: null, errors: [`${label}: missing frontmatter opening '---'`] };
  }

  const end = lines.indexOf("---", 1);
  if (end === -1) {
    return { values: null, errors: [`${label}: missing frontmatter closing '---'`] };
  }

  const values: Frontmatter = Object.create(null) as Frontmatter;
  const errors: string[] = [];
  for (let index = 1; index < end; index += 1) {
    const line = lines[index];
    if (!line.trim()) continue;
    const colon = line.indexOf(":");
    if (colon === -1) {
      errors.push(`${label}:${index + 1}: expected a key: value line`);
      continue;
    }
    const key = line.slice(0, colon);
    const value = line.slice(colon + 1).trim();
    if (!KEY_NAME.test(key) || !value) {
      errors.push(`${label}:${index + 1}: invalid frontmatter field`);
      continue;
    }
    if (Object.hasOwn(values, key)) {
      errors.push(`${label}:${index + 1}: duplicate field '${key}'`);
      continue;
    }
    values[key] = value;
  }
  return { values, errors };
}

/** The frontmatter of a document that was read, or the read error. A missing document has none. */
export function documentFrontmatter(label: string, document: DocumentRead): FrontmatterResult {
  if (document.type === "missing") return { values: null, errors: [] };
  if (document.type === "unreadable") return { values: null, errors: [`cannot read ${label}: ${document.error}`] };
  return parseFrontmatter(label, document.text);
}
