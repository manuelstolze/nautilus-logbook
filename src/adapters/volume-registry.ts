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
}

/** Stores named volume paths in the machine-local TOML file in the config folder. */
export class VolumeRegistryFile implements VolumeRegistry {
  private readonly root: string;
  private readonly file: string;

  constructor({ root, file }: VolumeRegistryLocation) {
    this.root = resolve(root);
    this.file = resolve(file);
  }

  /** Whether `path` is the Logbook root or lies inside it, after resolving `..` and symbolic links. */
  private async insideRoot(path: string): Promise<boolean> {
    const [root, target] = await Promise.all([realPath(this.root), realPath(path)]);
    return target === root || target.startsWith(root.endsWith(sep) ? root : root + sep);
  }

  async list(): Promise<VolumeRegistration[]> {
    let text: string;
    try {
      text = await readFile(this.file, "utf8");
    } catch (error) {
      if (isMissingFile(error)) return [];
      throw new Error(`cannot read ${this.file}`, { cause: error });
    }
    return Promise.all(
      parseRegistry(text, this.file).map(async ({ name, path }) => ({
        name,
        path,
        insideRoot: await this.insideRoot(path),
      })),
    );
  }

  /** Registers a volume at `path`, which the caller has already resolved to an absolute path. */
  async register(name: string, path: string): Promise<VolumeRegistration> {
    if (!NAME.test(name)) throw new CommandError("invalid volume name: use lowercase kebab-case", "usage");
    const entries = await this.list();
    if (entries.some((entry) => entry.name === name)) {
      throw new CommandError(`volume name ${JSON.stringify(name)} is already registered`, "refused");
    }
    const target = resolve(path);
    if (await this.insideRoot(target)) throw new CommandError(INSIDE_ROOT, "usage");
    if (entries.some((entry) => entry.path === target)) {
      const existing = entries.find((entry) => entry.path === target)!;
      throw new CommandError(`path is already registered as volume ${JSON.stringify(existing.name)}`, "refused");
    }
    try {
      await mkdir(target, { recursive: true });
      const updated = [...entries, { name, path: target }];
      await this.write(renderRegistry(updated));
      return { name, path: target, insideRoot: false };
    } catch (error) {
      throw new Error(`could not register volume '${name}'`, { cause: error });
    }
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
