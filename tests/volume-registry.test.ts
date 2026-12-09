import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmod, mkdtemp, mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, test } from "node:test";
import { GitCli } from "../src/adapters/git-cli.ts";
import { VolumeRegistryFile } from "../src/adapters/volume-registry.ts";
import { configFolder, openRegistry } from "../scripts/logbook.ts";
import { git } from "./helpers/git.ts";

const PROJECT_ROOT = resolve(import.meta.dirname, "..");
let temporary: string;

afterEach(async () => {
  if (temporary) await rm(temporary, { recursive: true, force: true });
});

/** A temporary folder that holds a Logbook root, `logbook/`, and room for volumes beside it. */
async function root(): Promise<string> {
  temporary = await mkdtemp(join(tmpdir(), "logbook-volumes-"));
  const logbook = join(temporary, "logbook");
  await mkdir(logbook);
  return logbook;
}

/** The registry file of the temporary folder, in a config folder beside the Logbook root. */
function registryFile(): string {
  return join(temporary, "config", "nautilus-logbook", "volumes.toml");
}

/** A registry for the Logbook root `path`, with its file in the temporary config folder. */
function registryAt(path: string): VolumeRegistryFile {
  return new VolumeRegistryFile({ root: path, file: registryFile() });
}

test("registers a volume at the given absolute path and writes only the registry file", async () => {
  const path = await root();
  const volume = await registryAt(path).register("work", join(temporary, "work"));
  assert.deepEqual(volume, { name: "work", path: join(temporary, "work"), insideRoot: false });
  assert.deepEqual(await registryAt(path).list(), [volume]);
  assert.equal(
    await readFile(registryFile(), "utf8"),
    `[volumes]\nwork = ${JSON.stringify(join(temporary, "work"))}\n`,
  );
  assert.deepEqual(await readdir(path), []);
  assert.equal(
    execFileSync("git", ["check-ignore", "local/volumes.toml"], {
      cwd: PROJECT_ROOT,
      encoding: "utf8",
    }).trim(),
    "local/volumes.toml",
  );
});

test("has no default volume location", async () => {
  const path = await root();
  const registry = registryAt(path);
  await assert.rejects(registry.register("work", undefined as unknown as string));
  assert.deepEqual(await readdir(path), []);
  assert.deepEqual(await registry.list(), []);
});

test("validates volume names and paths without writing", async () => {
  const path = await root();
  const registry = registryAt(path);
  const target = join(temporary, "work");

  await assert.rejects(registry.validate("Bad_Name", target), {
    code: "usage",
    message: "invalid volume name: use lowercase kebab-case",
  });
  await assert.rejects(registry.validate("work", path), {
    code: "usage",
    message: "a volume must not lie inside the Logbook root",
  });
  assert.deepEqual(await readdir(temporary), ["logbook"]);

  const first = await registry.register("work", target);
  await assert.rejects(registry.validate("work", join(temporary, "other")), {
    code: "refused",
    message: 'volume name "work" is already registered',
  });
  await assert.rejects(registry.validate("private", first.path), {
    code: "refused",
    message: 'path is already registered as volume "work"',
  });
  assert.deepEqual(await registry.list(), [first]);
});

test("unregisters only the matching volume path and leaves its folder in place", async () => {
  const path = await root();
  const registry = registryAt(path);
  const volumePath = join(temporary, "work");
  await registry.register("work", volumePath);

  await assert.rejects(registry.unregister("work", join(temporary, "other")), /different path/);
  await registry.unregister("work", volumePath);
  assert.deepEqual(await registry.list(), []);
  assert.deepEqual(await readdir(volumePath), []);
});

test("refuses the Logbook root and every path inside it, also through .. and symbolic links", async () => {
  const path = await root();
  const registry = registryAt(path);
  await symlink(path, join(temporary, "link"));
  await mkdir(join(temporary, "elsewhere"));
  const refused = [
    path,
    join(path, "x", "work"),
    `${temporary}/elsewhere/../logbook/work`,
    join(temporary, "link"),
    join(temporary, "link", "not-yet", "work"),
  ];
  for (const target of refused) {
    await assert.rejects(
      registry.register("work", target),
      { code: "usage", message: "a volume must not lie inside the Logbook root" },
      target,
    );
  }
  assert.deepEqual(await readdir(path), []);
  assert.deepEqual(await registry.list(), []);
});

test("accepts a path beside the Logbook root whose name starts with the root's name", async () => {
  const path = await root();
  const volume = await registryAt(path).register("work", `${path}-volumes/work`);
  assert.equal(volume.path, `${path}-volumes/work`);
});

test("registers an existing Git repository without changing its history or files", async () => {
  const path = await root();
  const volumePath = join(temporary, "existing");
  await mkdir(volumePath);
  await writeFile(join(volumePath, "keep.txt"), "keep\n");
  git(volumePath, "init", "--quiet", "--initial-branch=main");
  git(volumePath, "add", "keep.txt");
  git(volumePath, "commit", "--quiet", "-m", "existing");
  const head = git(volumePath, "rev-parse", "HEAD");

  const volume = await registryAt(path).register("work", volumePath);
  assert.equal(volume.path, volumePath);
  assert.equal(git(volumePath, "rev-parse", "HEAD"), head);
  assert.equal(await readFile(join(volumePath, "keep.txt"), "utf8"), "keep\n");
});

test("refuses invalid names, duplicate names, and a path used by another volume", async () => {
  const path = await root();
  const registry = registryAt(path);
  await assert.rejects(registry.register("Bad_Name", join(temporary, "bad")), {
    code: "usage",
    message: /invalid volume name/,
  });
  const first = await registry.register("work", join(temporary, "work"));
  await assert.rejects(registry.register("work", join(temporary, "other")), {
    code: "refused",
    message: /already registered/,
  });
  await assert.rejects(registry.register("private", first.path), /already registered as volume "work"/);
});

test("does not replace files in an existing volume folder", async () => {
  const path = await root();
  const volumePath = join(temporary, "folder");
  await mkdir(volumePath);
  await writeFile(join(volumePath, "data.txt"), "original\n");
  await registryAt(path).register("work", volumePath);
  assert.equal(await readFile(join(volumePath, "data.txt"), "utf8"), "original\n");
});

test("initializes a Git repository without making a commit", async () => {
  await root();
  const volumePath = join(temporary, "volume");
  await mkdir(volumePath);
  const gitAdapter = new GitCli(volumePath);
  await gitAdapter.init();
  assert.equal(await gitAdapter.isRepository(), true);
  const head = spawnSync("git", ["-C", volumePath, "rev-parse", "HEAD"], { encoding: "utf8" });
  assert.notEqual(head.status, 0);
});

test("rethrows a volume path that cannot be resolved for any reason but being missing", async () => {
  const path = await root();
  const loop = join(temporary, "loop");
  await symlink(loop, loop);
  await assert.rejects(registryAt(path).register("loop", loop), { code: "ELOOP" });
});

test("rethrows a registry file that cannot be read as anything but missing", async () => {
  const path = await root();
  assert.deepEqual(await registryAt(path).list(), []);
  await mkdir(registryFile(), { recursive: true });
  await assert.rejects(registryAt(path).list(), (error: Error) => {
    assert.match(error.message, new RegExp(`cannot read ${registryFile().replaceAll(".", "\\.")}`));
    assert.equal((error.cause as NodeJS.ErrnoException).code, "EISDIR");
    return true;
  });
});

test("resolves the config folder from an absolute XDG_CONFIG_HOME, else $HOME/.config", () => {
  assert.equal(configFolder({ XDG_CONFIG_HOME: "/xdg", HOME: "/home/me" }), "/xdg");
  assert.equal(configFolder({ HOME: "/home/me" }), "/home/me/.config");
  assert.equal(configFolder({ XDG_CONFIG_HOME: "relative/dir", HOME: "/home/me" }), "/home/me/.config");
  assert.equal(configFolder({ XDG_CONFIG_HOME: "", HOME: "/home/me" }), "/home/me/.config");
});

test("places the registry at <config folder>/nautilus-logbook/volumes.toml", async () => {
  await root();
  const registry = openRegistry({ XDG_CONFIG_HOME: join(temporary, "xdg") });
  await registry.register("work", join(temporary, "work"));
  assert.equal(
    await readFile(join(temporary, "xdg", "nautilus-logbook", "volumes.toml"), "utf8"),
    `[volumes]\nwork = ${JSON.stringify(join(temporary, "work"))}\n`,
  );
});

test("creates the config folder and leaves no temporary file after a write", async () => {
  const path = await root();
  await registryAt(path).register("work", join(temporary, "work"));
  assert.deepEqual(await readdir(dirname(registryFile())), ["volumes.toml"]);
});

test("keeps the previous registry and leaves no temporary file when a write fails", async (t) => {
  if (process.getuid?.() === 0) return t.skip("a read-only folder does not stop root");
  const path = await root();
  const registry = registryAt(path);
  await registry.register("work", join(temporary, "work"));
  const before = await readFile(registryFile(), "utf8");
  await chmod(dirname(registryFile()), 0o500);
  try {
    await assert.rejects(registry.register("other", join(temporary, "other")), /could not register volume 'other'/);
  } finally {
    await chmod(dirname(registryFile()), 0o700);
  }
  assert.equal(await readFile(registryFile(), "utf8"), before);
  assert.deepEqual(await readdir(dirname(registryFile())), ["volumes.toml"]);
});

/** A registry for the Logbook root `path` with a legacy file under `<path>/local`, and the copy notices it raised. */
function withLegacy(path: string): { registry: VolumeRegistryFile; legacy: string; copied: string[] } {
  const legacy = join(path, "local", "volumes.toml");
  const copied: string[] = [];
  const registry = new VolumeRegistryFile({
    root: path,
    file: registryFile(),
    legacyFile: legacy,
    onCopied: (file) => copied.push(file),
  });
  return { registry, legacy, copied };
}

test("copies the legacy registry once, leaves it unchanged, and reports the copy", async () => {
  const path = await root();
  const { registry, legacy, copied } = withLegacy(path);
  const text = `[volumes]\nwork = ${JSON.stringify(join(temporary, "work"))}\n`;
  await mkdir(dirname(legacy), { recursive: true });
  await writeFile(legacy, text);

  const first = await registry.list();
  assert.deepEqual(first, [{ name: "work", path: join(temporary, "work"), insideRoot: false }]);
  assert.equal(await readFile(registryFile(), "utf8"), text);
  assert.equal(await readFile(legacy, "utf8"), text);
  assert.deepEqual(copied, [registryFile()]);
  assert.deepEqual(await readdir(dirname(registryFile())), ["volumes.toml"]);

  assert.deepEqual(await registry.list(), first);
  assert.deepEqual(copied, [registryFile()]);
});

test("refuses an invalid legacy registry by its own path and creates no file", async () => {
  const path = await root();
  const { registry, legacy, copied } = withLegacy(path);
  await mkdir(dirname(legacy), { recursive: true });
  await writeFile(legacy, "not toml\n");

  await assert.rejects(registry.list(), (error: Error) => {
    assert.equal(error.message, `${legacy} has invalid TOML`);
    return true;
  });
  assert.deepEqual(copied, []);
  assert.deepEqual(await readdir(temporary), ["logbook"]);
});

test("never reads the legacy registry once the registry file exists", async () => {
  const path = await root();
  const { registry, legacy, copied } = withLegacy(path);
  await mkdir(dirname(legacy), { recursive: true });
  await writeFile(legacy, "not toml\n");
  await mkdir(dirname(registryFile()), { recursive: true });
  await writeFile(registryFile(), `[volumes]\nwork = ${JSON.stringify(join(temporary, "work"))}\n`);

  assert.deepEqual(
    (await registry.list()).map(({ name }) => name),
    ["work"],
  );
  assert.deepEqual(copied, []);
});

test("names the registry file in the error for a broken registry", async () => {
  const path = await root();
  await mkdir(dirname(registryFile()), { recursive: true });
  await writeFile(registryFile(), "not toml\n");
  await assert.rejects(registryAt(path).list(), { message: `${registryFile()} has invalid TOML` });
});
