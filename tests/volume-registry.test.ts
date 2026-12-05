import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, test } from "node:test";
import { GitCli } from "../src/adapters/git-cli.ts";
import { VolumeRegistryFile } from "../src/adapters/volume-registry.ts";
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

test("registers a volume at the given absolute path and ignores its local registry", async () => {
  const path = await root();
  const volume = await new VolumeRegistryFile(path).register("work", join(temporary, "work"));
  assert.deepEqual(volume, { name: "work", path: join(temporary, "work"), insideRoot: false });
  assert.deepEqual(await new VolumeRegistryFile(path).list(), [volume]);
  assert.equal(
    await readFile(join(path, "local", "volumes.toml"), "utf8"),
    `[volumes]\nwork = ${JSON.stringify(join(temporary, "work"))}\n`,
  );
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
  const registry = new VolumeRegistryFile(path);
  await assert.rejects(registry.register("work", undefined as unknown as string));
  assert.deepEqual(await readdir(path), []);
  assert.deepEqual(await registry.list(), []);
});

test("refuses the Logbook root and every path inside it, also through .. and symbolic links", async () => {
  const path = await root();
  const registry = new VolumeRegistryFile(path);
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
  const volume = await new VolumeRegistryFile(path).register("work", `${path}-volumes/work`);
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

  const volume = await new VolumeRegistryFile(path).register("work", volumePath);
  assert.equal(volume.path, volumePath);
  assert.equal(git(volumePath, "rev-parse", "HEAD"), head);
  assert.equal(await readFile(join(volumePath, "keep.txt"), "utf8"), "keep\n");
});

test("refuses invalid names, duplicate names, and a path used by another volume", async () => {
  const path = await root();
  const registry = new VolumeRegistryFile(path);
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
  await new VolumeRegistryFile(path).register("work", volumePath);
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
  await assert.rejects(new VolumeRegistryFile(path).register("loop", loop), { code: "ELOOP" });
});

test("rethrows a registry file that cannot be read as anything but missing", async () => {
  const path = await root();
  assert.deepEqual(await new VolumeRegistryFile(path).list(), []);
  await mkdir(join(path, "local", "volumes.toml"), { recursive: true });
  await assert.rejects(new VolumeRegistryFile(path).list(), (error: Error) => {
    assert.match(error.message, /cannot read local\/volumes\.toml/);
    assert.equal((error.cause as NodeJS.ErrnoException).code, "EISDIR");
    return true;
  });
});
