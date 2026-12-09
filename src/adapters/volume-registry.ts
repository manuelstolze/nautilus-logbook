import { mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import type { VolumeRegistration, VolumeRegistry } from "../commands/ports.ts";
import { CommandError } from "../domain/errors.ts";
import { isMissingFile } from "./missing-file.ts";

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const INSIDE_ROOT = "a volume must not lie inside the Logbook root";

/**
 * The real path of `path`: symbolic links and `..` resolved. A path that does
 * not exist yet is judged by its nearest existing ancestor, with the rest
 * joined on.
 */
async function realPath(path: string): Promise<string> {
  const missing: string[] = [];
  let current = resolve(path);
  for (;;) {
    try {
      return join(await realpath(current), ...missing.reverse());
    } catch (error) {
      if (!isMissingFile(error)) throw error;
      const parent = dirname(current);
      if (parent === current) return join(current, ...missing.reverse());
      missing.push(basename(current));
      current = parent;
    }
  }
}

function stripComment(line: string): string {
  let quoted = false;
  let escaped = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (escaped) escaped = false;
    else if (character === "\\" && quoted) escaped = true;
    else if (character === '"') quoted = !quoted;
    else if (character === "#" && !quoted && (index === 0 || /\s/.test(line[index - 1]))) return line.slice(0, index);
  }
  return line;
}

function parseRegistry(text: string, label: string): Array<{ name: string; path: string }> {
  const lines = text.split(/\r?\n/);
  const entries = new Map<string, string>();
  let inVolumes = false;
  for (const rawLine of lines) {
    const line = stripComment(rawLine).trim();
    if (!line) continue;
    if (line === "[volumes]") {
      if (inVolumes) throw new Error(`${label} has a repeated volumes table`);
      inVolumes = true;
      continue;
    }
    if (!inVolumes) throw new Error(`${label} has invalid TOML`);
    const match = /^([a-z0-9]+(?:-[a-z0-9]+)*)\s*=\s*("(?:[^"\\]|\\.)*")$/.exec(line);
    if (!match) throw new Error(`${label} has invalid TOML`);
    const name = match[1];
    if (entries.has(name)) throw new Error(`${label} registers volume ${JSON.stringify(name)} more than once`);
    let path: unknown;
    try {
      path = JSON.parse(match[2]);
    } catch {
      throw new Error(`${label} has invalid TOML`);
    }
    if (!NAME.test(name) || typeof path !== "string" || !isAbsolute(path)) {
      throw new Error(`${label} has an invalid volume entry`);
    }
    entries.set(name, resolve(path));
  }
  if (entries.size > 0 && !inVolumes) throw new Error(`${label} has no volumes table`);
  const seenPaths = new Set<string>();
  for (const path of entries.values()) {
    if (seenPaths.has(path)) throw new Error(`${label} registers one path under more than one name`);
    seenPaths.add(path);
  }
  return [...entries].map(([name, path]) => ({ name, path }));
}

function renderRegistry(entries: Array<{ name: string; path: string }>): string {
  const rows = entries.map(({ name, path }) => `${name} = ${JSON.stringify(path)}`);
  return `[volumes]\n${rows.length > 0 ? `${rows.join("\n")}\n` : ""}`;
}

/** Where the registry lives, and where an older one may still sit. */
export interface VolumeRegistryLocation {
  /** The Logbook's install folder; it only decides which volume paths are refused. */
  root: string;
  /** The registry file, in the change owner's config folder. */
  file: string;
  /** An older registry, copied to `file` once when `file` is missing. It is never changed or deleted. */
  legacyFile?: string;
  /** Called with `file` after the copy, so the caller can warn once. */
  onCopied?: (file: string) => void;
}

/** Stores named volume paths in the machine-local TOML file in the config folder. */
export class VolumeRegistryFile implements VolumeRegistry {
  private readonly root: string;
  private readonly file: string;
  private readonly legacyFile: string | undefined;
  private readonly onCopied: ((file: string) => void) | undefined;

  constructor({ root, file, legacyFile, onCopied }: VolumeRegistryLocation) {
    this.root = resolve(root);
    this.file = resolve(file);
    this.legacyFile = legacyFile === undefined ? undefined : resolve(legacyFile);
    this.onCopied = onCopied;
  }

  /** The registry's entries. A missing registry file triggers the one-time copy of the legacy one, if any. */
  private async load(): Promise<Array<{ name: string; path: string }>> {
    const text = await this.read(this.file);
    if (text !== undefined) return parseRegistry(text, this.file);
    const legacy = this.legacyFile === undefined ? undefined : await this.read(this.legacyFile);
    if (legacy === undefined) return [];
    const entries = parseRegistry(legacy, this.legacyFile!);
    await this.write(legacy);
    this.onCopied?.(this.file);
    return entries;
  }

  /** The text of `file`, or `undefined` when it is missing. */
  private async read(file: string): Promise<string | undefined> {
    try {
      return await readFile(file, "utf8");
    } catch (error) {
      if (isMissingFile(error)) return undefined;
      throw new Error(`cannot read ${file}`, { cause: error });
    }
  }

  /** Whether `path` is the Logbook root or lies inside it, after resolving `..` and symbolic links. */
  private async insideRoot(path: string): Promise<boolean> {
    const [root, target] = await Promise.all([realPath(this.root), realPath(path)]);
    return target === root || target.startsWith(root.endsWith(sep) ? root : root + sep);
  }

  async list(): Promise<VolumeRegistration[]> {
    const entries = await this.load();
    return Promise.all(
      entries.map(async ({ name, path }) => ({
        name,
        path,
        insideRoot: await this.insideRoot(path),
      })),
    );
  }

  /** Checks the name and path without creating a folder or changing the registry. */
  async validate(name: string, path: string): Promise<VolumeRegistration> {
    return (await this.checkedRegistration(name, path)).registration;
  }

  /** Registers a volume at `path`, which the caller has already resolved to an absolute path. */
  async register(name: string, path: string): Promise<VolumeRegistration> {
    const { entries, registration } = await this.checkedRegistration(name, path);
    try {
      await mkdir(registration.path, { recursive: true });
      const updated = [...entries, { name, path: registration.path }];
      await this.write(renderRegistry(updated));
      return registration;
    } catch (error) {
      throw new Error(`could not register volume '${name}'`, { cause: error });
    }
  }

  async unregister(name: string, path: string): Promise<void> {
    const entries = await this.load();
    const existing = entries.find((entry) => entry.name === name);
    if (!existing) return;
    if (existing.path !== resolve(path)) throw new Error(`cannot remove volume '${name}' at a different path`);
    await this.write(renderRegistry(entries.filter((entry) => entry.name !== name)));
  }

  private async checkedRegistration(
    name: string,
    path: string,
  ): Promise<{ entries: Array<{ name: string; path: string }>; registration: VolumeRegistration }> {
    if (!NAME.test(name)) throw new CommandError("invalid volume name: use lowercase kebab-case", "usage");
    const entries = await this.list();
    if (entries.some((entry) => entry.name === name)) {
      throw new CommandError(`volume name ${JSON.stringify(name)} is already registered`, "refused");
    }
    const target = resolve(path);
    if (await this.insideRoot(target)) throw new CommandError(INSIDE_ROOT, "usage");
    const existing = entries.find((entry) => entry.path === target);
    if (existing) {
      throw new CommandError(`path is already registered as volume ${JSON.stringify(existing.name)}`, "refused");
    }
    return { entries, registration: { name, path: target, insideRoot: false } };
  }

  /** Writes the registry through a temporary file, so a failed write leaves the previous file and no temporary one. */
  private async write(text: string): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true });
    const temporary = `${this.file}.${process.pid}.tmp`;
    try {
      await writeFile(temporary, text, "utf8");
      await rename(temporary, this.file);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }
}
