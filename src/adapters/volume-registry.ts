import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import type { VolumeRegistration, VolumeRegistry } from "../commands/ports.ts";
import { CommandError } from "../domain/errors.ts";

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FILE = "local/volumes.toml";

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

function parseRegistry(text: string): VolumeRegistration[] {
  const lines = text.split(/\r?\n/);
  const entries = new Map<string, string>();
  let inVolumes = false;
  for (const rawLine of lines) {
    const line = stripComment(rawLine).trim();
    if (!line) continue;
    if (line === "[volumes]") {
      if (inVolumes) throw new Error(`${FILE} has a repeated volumes table`);
      inVolumes = true;
      continue;
    }
    if (!inVolumes) throw new Error(`${FILE} has invalid TOML`);
    const match = /^([a-z0-9]+(?:-[a-z0-9]+)*)\s*=\s*("(?:[^"\\]|\\.)*")$/.exec(line);
    if (!match) throw new Error(`${FILE} has invalid TOML`);
    const name = match[1];
    if (entries.has(name)) throw new Error(`${FILE} registers volume ${JSON.stringify(name)} more than once`);
    let path: unknown;
    try {
      path = JSON.parse(match[2]);
    } catch {
      throw new Error(`${FILE} has invalid TOML`);
    }
    if (!NAME.test(name) || typeof path !== "string" || !isAbsolute(path)) {
      throw new Error(`${FILE} has an invalid volume entry`);
    }
    entries.set(name, resolve(path));
  }
  if (entries.size > 0 && !inVolumes) throw new Error(`${FILE} has no volumes table`);
  const seenPaths = new Set<string>();
  for (const path of entries.values()) {
    if (seenPaths.has(path)) throw new Error(`${FILE} registers one path under more than one name`);
    seenPaths.add(path);
  }
  return [...entries].map(([name, path]) => ({ name, path }));
}

function renderRegistry(entries: VolumeRegistration[]): string {
  const rows = entries.map(({ name, path }) => `${name} = ${JSON.stringify(path)}`);
  return `[volumes]\n${rows.length > 0 ? `${rows.join("\n")}\n` : ""}`;
}

/** Stores named volume paths in the ignored, machine-local TOML file. */
export class VolumeRegistryFile implements VolumeRegistry {
  private readonly root: string;
  private readonly file: string;

  constructor(root: string) {
    this.root = resolve(root);
    this.file = resolve(this.root, FILE);
  }

  async list(): Promise<VolumeRegistration[]> {
    let text: string;
    try {
      text = await readFile(this.file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw new Error(`cannot read ${FILE}`);
    }
    return parseRegistry(text);
  }

  /** Registers a volume at `path`, which the caller has already resolved to an absolute path. */
  async register(name: string, path: string): Promise<VolumeRegistration> {
    if (!NAME.test(name)) throw new CommandError("invalid volume name: use lowercase kebab-case", "usage");
    const entries = await this.list();
    if (entries.some((entry) => entry.name === name)) {
      throw new CommandError(`volume name ${JSON.stringify(name)} is already registered`, "refused");
    }
    const target = resolve(path);
    if (entries.some((entry) => entry.path === target)) {
      const existing = entries.find((entry) => entry.path === target)!;
      throw new CommandError(`path is already registered as volume ${JSON.stringify(existing.name)}`, "refused");
    }
    try {
      await mkdir(target, { recursive: true });
      const updated = [...entries, { name, path: target }];
      await mkdir(dirname(this.file), { recursive: true });
      await writeFile(this.file, renderRegistry(updated), "utf8");
      return { name, path: target };
    } catch {
      throw new Error(`could not register volume '${name}'`);
    }
  }
}
