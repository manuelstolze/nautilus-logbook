import { KEY } from "./change.ts";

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
      if (range.key === other.key && rangesOverlap(range, other)) return { error: `key ranges of '${range.key}' overlap` };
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
 * `folderKey`. The current key is the record's current key when one of its
 * ranges holds the number, else the latest key whose range holds it, else the
 * folder's key. The former keys are the other keys whose ranges hold the
 * number, in recorded order, with the folder's key first when no range holds
 * it. Without a record, the folder's key is the only key.
 */
export function changeKeys(record: KeyRecord | undefined, folderKey: string, number: number): ChangeKeys {
  if (record === undefined) return { current: folderKey, former: [] };
  const holding = [...new Set(record.ranges.filter((range) => rangeHolds(range, range.key, number)).map((range) => range.key))];
  const current = holding.includes(record.key) ? record.key : (holding.at(-1) ?? folderKey);
  const former = holding.filter((key) => key !== current);
  if (folderKey !== current && !holding.includes(folderKey)) former.unshift(folderKey);
  return { current, former };
}
