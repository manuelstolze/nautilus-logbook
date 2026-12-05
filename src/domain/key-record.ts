import { CommandError, KEY, NUMBER_PREFIX } from "./change.ts";
import type { RepositoryFolder, Snapshot } from "./snapshot.ts";

// A repository's key record: its current key and the key ranges it holds, kept as
// `<repository-id>/repository.toml` in its volume. Parsing and rendering are pure.

/** The file name of a key record in a repository folder. */
export const KEY_RECORD_FILE = "repository.toml";

/** The change numbers a repository holds under one key, from `first` to `last`, or open without `last`. */
export type KeyRange = { key: string; first: number; last?: number };

/** A repository's current key and its key ranges, in recorded order. */
export type KeyRecord = { key: string; ranges: KeyRange[] };

export type KeyRecordResult = { record: KeyRecord; error?: undefined } | { record?: undefined; error: string };

const MAX_NUMBER = 9999;
const STRING_FIELD = /^([a-z]+)\s*=\s*"([^"\\]*)"$/;
const NUMBER_FIELD = /^([a-z]+)\s*=\s*([0-9]+)$/;

function stripComment(line: string): string {
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') quoted = !quoted;
    else if (character === "#" && !quoted) return line.slice(0, index);
  }
  return line;
}

type Table = { line: number; fields: Map<string, string | number> };

function readTables(text: string): { top: Table; ranges: Table[] } | { error: string } {
  const top: Table = { line: 1, fields: new Map() };
  const ranges: Table[] = [];
  let current = top;
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = stripComment(lines[index]).trim();
    const number = index + 1;
    if (!line) continue;
    if (line === "[[ranges]]") {
      current = { line: number, fields: new Map() };
      ranges.push(current);
      continue;
    }
    const string = STRING_FIELD.exec(line);
    const integer = string ? null : NUMBER_FIELD.exec(line);
    const match = string ?? integer;
    if (!match) return { error: `unknown syntax on line ${number}: ${line}` };
    const [, name, value] = match;
    if (current.fields.has(name)) return { error: `field '${name}' appears more than once on line ${number}` };
    current.fields.set(name, string ? value : Number(value));
  }
  return { top, ranges };
}

function keyField(table: Table, where: string): string | { error: string } {
  const key = table.fields.get("key");
  if (key === undefined) return { error: `${where} has no key` };
  if (typeof key !== "string") return { error: `${where} key must be a quoted string` };
  if (!KEY.test(key)) return { error: `${where} key '${key}' is not a valid repository key (expected <KEY>)` };
  return key;
}

function numberField(table: Table, name: string, where: string): number | undefined | { error: string } {
  const value = table.fields.get(name);
  if (value === undefined) return undefined;
  if (typeof value !== "number" || value < 1 || value > MAX_NUMBER) {
    return { error: `${where} ${name} must be a number from 1 to ${MAX_NUMBER}` };
  }
  return value;
}

/** Parses a key record, or returns a readable error. Never throws. */
export function parseKeyRecord(text: string): KeyRecordResult {
  const tables = readTables(text);
  if ("error" in tables) return { error: tables.error };
  for (const name of tables.top.fields.keys()) {
    if (name !== "key") return { error: `unknown field '${name}'` };
  }
  const key = keyField(tables.top, "the record");
  if (typeof key !== "string") return key;
  if (tables.ranges.length === 0) return { error: "the record has no key range" };
  const ranges: KeyRange[] = [];
  for (const [index, table] of tables.ranges.entries()) {
    const where = `key range ${index + 1}`;
    for (const name of table.fields.keys()) {
      if (!["key", "first", "last"].includes(name)) return { error: `${where} has unknown field '${name}'` };
    }
    const rangeKey = keyField(table, where);
    if (typeof rangeKey !== "string") return rangeKey;
    const first = numberField(table, "first", where);
    if (first === undefined) return { error: `${where} has no first number` };
    if (typeof first !== "number") return first;
    const last = numberField(table, "last", where);
    if (last !== undefined && typeof last !== "number") return last;
    if (last !== undefined && last < first) return { error: `${where} ends before it starts` };
    ranges.push(last === undefined ? { key: rangeKey, first } : { key: rangeKey, first, last });
  }
  const open = ranges.filter((range) => range.last === undefined);
  if (open.length !== 1) return { error: `the record must have exactly one open key range, found ${open.length}` };
  if (open[0].key !== key) return { error: `the open key range uses '${open[0].key}', not the current key '${key}'` };
  for (const [index, range] of ranges.entries()) {
    for (const other of ranges.slice(index + 1)) {
      if (range.key === other.key && rangesOverlap(range, other))
        return { error: `key ranges of '${range.key}' overlap` };
    }
  }
  return { record: { key, ranges } };
}

/** Renders a key record as `repository.toml` text that parseKeyRecord reads back unchanged. */
export function renderKeyRecord(record: KeyRecord): string {
  const ranges = record.ranges.map((range) => {
    const last = range.last === undefined ? "" : `last = ${range.last}\n`;
    return `[[ranges]]\nkey = "${range.key}"\nfirst = ${range.first}\n${last}`;
  });
  return `key = "${record.key}"\n\n${ranges.join("\n")}`;
}

/** True when two key ranges share a change number. An open range runs without end. */
export function rangesOverlap(a: KeyRange, b: KeyRange): boolean {
  const aLast = a.last ?? Infinity;
  const bLast = b.last ?? Infinity;
  return a.first <= bLast && b.first <= aLast;
}

/** True when a key range holds this key and change number. */
export function rangeHolds(range: KeyRange, key: string, number: number): boolean {
  return range.key === key && range.first <= number && number <= (range.last ?? Infinity);
}

/** The IDs of one change number under a key record: its current key and its former keys, oldest first. */
export type ChangeKeys = { current: string; former: string[] };

/**
 * The keys of change number `number` in a repository whose change folder uses
 * `folderKey`. When a range of the folder's key holds the number, the current
 * key is the record's current key if one of its ranges holds the number, else
 * the latest key whose range holds it; the former keys are the other keys
 * whose ranges hold it, in recorded order. Without a record, or for a folder
 * outside its key ranges, which `check` reports, the folder's key is the only key.
 */
export function changeKeys(record: KeyRecord | undefined, folderKey: string, number: number): ChangeKeys {
  if (record === undefined || !record.ranges.some((range) => rangeHolds(range, folderKey, number)))
    return { current: folderKey, former: [] };
  const holding = [
    ...new Set(record.ranges.filter((range) => rangeHolds(range, range.key, number)).map((range) => range.key)),
  ];
  const current = holding.includes(record.key) ? record.key : holding.at(-1)!;
  return { current, former: holding.filter((key) => key !== current) };
}

/** A repository's place, `<volume>:<repository-id>`, as messages name it. */
function placeOf(repository: RepositoryFolder): string {
  return `${repository.volume}:${repository.name}`;
}

/** The numbers of a repository folder's change folders, whatever key their names use. */
function folderNumbersOf(repository: RepositoryFolder, key?: string): number[] {
  return repository.changes.flatMap((change) => {
    const match = NUMBER_PREFIX.exec(change.name);
    return match && (key === undefined || match[1] === key) ? [Number(match[2])] : [];
  });
}

/**
 * The repositories other than `repositoryId` that hold `key`: `current` when
 * it is their current key or their change folders use it without a key record,
 * `former` when only closed key ranges of theirs hold it. Each as
 * `<volume>:<repository-id>`.
 */
export function keyHolders(
  snapshot: Snapshot,
  key: string,
  repositoryId: string,
): { current: string[]; former: string[] } {
  const current: string[] = [];
  const former: string[] = [];
  for (const repository of snapshot.repositories) {
    if (repository.name === repositoryId) continue;
    const record = repository.keyRecord;
    if (record === undefined) {
      if (folderNumbersOf(repository, key).length > 0) current.push(placeOf(repository));
    } else if (record.key === key) current.push(placeOf(repository));
    else if (record.ranges.some((range) => range.key === key)) former.push(placeOf(repository));
  }
  return { current, former };
}

/**
 * Refuses `key` for `repositoryId` when another repository holds it as its
 * current key, or as a former key without `reuse`; the message names the holder.
 */
export function requireFreeKey(snapshot: Snapshot, key: string, repositoryId: string, reuse: boolean): void {
  const holders = keyHolders(snapshot, key, repositoryId);
  if (holders.current.length > 0) {
    throw new CommandError(`repository key '${key}' is already held by ${holders.current.join(", ")}`, "refused");
  }
  if (holders.former.length > 0 && !reuse) {
    throw new CommandError(
      `repository key '${key}' is a former key of ${holders.former.join(", ")}; take it again with --reuse`,
      "refused",
    );
  }
}

/**
 * The key record of `repositoryId` after changing its current key to `newKey`.
 * The change numbers stay: the open range closes at the highest number the
 * repository used in it, and a range of `newKey` opens at the same first
 * number. An open range with no change in it is dropped, which releases its
 * key. The repository's own ranges of `newKey` that the new range covers merge
 * into it, so taking back an own former key needs no `reuse`. Refuses an
 * invalid or unchanged key, a key another repository holds as its current
 * key, another repository's former key without `reuse`, and a new range that
 * overlaps another repository's range of `newKey`.
 */
export function changeKey(
  snapshot: Snapshot,
  repositoryId: string,
  newKey: string,
  options: { reuse?: boolean } = {},
): KeyRecord {
  if (!KEY.test(newKey)) throw new CommandError(`invalid repository key: ${newKey} (expected <KEY>)`, "refused");
  const folders = snapshot.repositories.filter((repository) => repository.name === repositoryId);
  const broken = folders.find((repository) => repository.keyRecordError !== undefined);
  if (broken)
    throw new CommandError(`the key record of ${placeOf(broken)} is malformed: ${broken.keyRecordError}`, "refused");
  const repository = folders.find((folder) => folder.keyRecord !== undefined);
  if (repository?.keyRecord === undefined) {
    throw new CommandError(
      `repository '${repositoryId}' has no key record; record its key first with: logbook key add ${newKey} --repo ${repositoryId}`,
      "refused",
    );
  }
  const record = repository.keyRecord;
  if (record.key === newKey)
    throw new CommandError(`repository '${repositoryId}' already uses key '${newKey}'`, "refused");
  requireFreeKey(snapshot, newKey, repositoryId, options.reuse === true);

  const open = record.ranges.find((range) => range.last === undefined)!;
  const used = folders.flatMap((folder) => folderNumbersOf(folder)).filter((number) => number >= open.first);
  let first = open.first;
  const ranges: KeyRange[] = [];
  for (const range of record.ranges) {
    if (range === open) {
      if (used.length > 0) ranges.push({ key: range.key, first: range.first, last: Math.max(...used) });
    } else if (range.key === newKey && (range.last ?? Infinity) >= open.first) first = Math.min(first, range.first);
    else ranges.push(range);
  }
  const opened: KeyRange = { key: newKey, first };
  const overlapping = snapshot.repositories
    .filter((other) => other.name !== repositoryId)
    .filter((other) => other.keyRecord?.ranges.some((range) => range.key === newKey && rangesOverlap(range, opened)))
    .map(placeOf);
  if (overlapping.length > 0) {
    throw new CommandError(
      `the change numbers of repository '${repositoryId}' from ${first} would overlap key ranges of '${newKey}' held by ${overlapping.join(", ")}`,
      "refused",
    );
  }
  ranges.push(opened);
  return { key: newKey, ranges };
}
