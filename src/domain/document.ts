import { CommandError, type Frontmatter } from "./change.ts";
import { parseFrontmatter } from "./frontmatter.ts";

/** A document split into its parts. Joining the parts gives back the exact text. */
export type DocumentParts = {
  /** The opening `---` line with its line ending. */
  opening: string;
  /** The frontmatter lines between the `---` lines, each with its line ending. */
  lines: string[];
  /** The closing `---` line with its line ending and the blank lines after it. */
  closing: string;
  /** Everything after the frontmatter and the blank lines, starting with the title heading. */
  body: string;
};

/** The lines of a text, each with its line ending. */
function linesOf(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

function content(line: string): string {
  return line.replace(/\r?\n$/, "");
}

function ending(line: string): string {
  return line.slice(content(line).length);
}

/** The field name of a frontmatter line, or null for a blank line or a line without a colon. */
function lineKey(line: string): string | null {
  const colon = line.indexOf(":");
  return colon === -1 ? null : line.slice(0, colon);
}

/** Splits a document into frontmatter and body. Throws a CommandError when its frontmatter is missing or invalid. */
export function splitDocument(label: string, text: string): DocumentParts {
  const { errors } = parseFrontmatter(label, text);
  if (errors.length > 0) throw new CommandError(errors.join("; "), "refused");
  const lines = linesOf(text);
  const end = lines.findIndex((line, index) => index > 0 && content(line) === "---");
  let bodyStart = end + 1;
  while (bodyStart < lines.length && content(lines[bodyStart]) === "") bodyStart += 1;
  return {
    opening: lines[0],
    lines: lines.slice(1, end),
    closing: lines.slice(end, bodyStart).join(""),
    body: lines.slice(bodyStart).join(""),
  };
}

export function joinDocument(parts: DocumentParts): string {
  return parts.opening + parts.lines.join("") + parts.closing + parts.body;
}

/** The frontmatter fields of a split document. */
export function documentFields(parts: DocumentParts): Frontmatter {
  return parseFrontmatter("", joinDocument(parts)).values ?? {};
}

function requireOneLine(name: string, value: string): void {
  if (!value.trim() || /[\r\n]/.test(value)) throw new CommandError(`${name} must be one non-empty line`, "usage");
}

/** Sets a field. An existing field keeps its place; a new one goes after the existing fields. */
export function setField(parts: DocumentParts, key: string, value: string): DocumentParts {
  requireOneLine(key, value);
  const eol = ending(parts.opening) || "\n";
  const index = parts.lines.findIndex((line) => lineKey(line) === key);
  const lines = [...parts.lines];
  if (index !== -1) {
    lines[index] = `${key}: ${value}${ending(lines[index]) || eol}`;
  } else {
    let last = lines.length - 1;
    while (last >= 0 && lineKey(lines[last]) === null) last -= 1;
    lines.splice(last + 1, 0, `${key}: ${value}${eol}`);
  }
  return { ...parts, lines };
}

export function removeField(parts: DocumentParts, key: string): DocumentParts {
  return { ...parts, lines: parts.lines.filter((line) => lineKey(line) !== key) };
}

/** Replaces the body. A blank line separates it from the frontmatter. */
export function setBody(parts: DocumentParts, body: string): DocumentParts {
  const eol = ending(parts.opening) || "\n";
  const closing = linesOf(parts.closing).length > 1 ? parts.closing : `---${eol}${eol}`;
  return { ...parts, closing, body };
}
