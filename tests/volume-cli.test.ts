import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, test } from "node:test";
import { git } from "./helpers/git.ts";

const PROJECT_ROOT = resolve(import.meta.dirname, "..");
const TSX_CLI = fileURLToPath(import.meta.resolve("tsx/cli"));
let outside: string;

afterEach(async () => {
  if (outside) await rm(outside, { recursive: true, force: true });
});

async function fixture(): Promise<string> {
  outside = await mkdtemp(join(tmpdir(), "logbook-volume-cli-"));
  const root = join(outside, "logbook");
  for (const folder of ["scripts", "src", "templates"]) {
    await mkdir(dirname(join(root, folder)), { recursive: true });
    await cp(join(PROJECT_ROOT, folder), join(root, folder), { recursive: true });
  }
  await writeFile(join(root, "package.json"), await readFile(join(PROJECT_ROOT, "package.json")));
  return root;
}

function run(root: string, args: string[]) {
  return spawnSync(process.execPath, [TSX_CLI, join(root, "scripts", "logbook.ts"), ...args], {
    cwd: outside,
    encoding: "utf8",
  });
}

test("init creates an uncommitted volume and volumes lists it without a path", async () => {
  const root = await fixture();
  const created = await run(root, ["init", "work", "--json"]);
  assert.equal(created.status, 0, created.stdout + created.stderr);
  assert.deepEqual(JSON.parse(created.stdout), { name: "work" });
  const invalid = await run(root, ["init", "Bad_Name"]);
  assert.equal(invalid.status, 1, invalid.stdout + invalid.stderr);
  const duplicate = await run(root, ["init", "work"]);
  assert.equal(duplicate.status, 1, duplicate.stdout + duplicate.stderr);

  const volume = join(root, "local", "volumes", "work");
  assert.equal(git(volume, "rev-parse", "--is-inside-work-tree"), "true");
  assert.throws(() => git(volume, "rev-parse", "HEAD"));
  const registered = await readFile(join(root, "local", "volumes.toml"), "utf8");
  assert.match(registered, /work = ".*local\/volumes\/work"/);

  const listed = await run(root, ["volumes", "--json"]);
  assert.equal(listed.status, 0, listed.stdout + listed.stderr);
  assert.deepEqual(JSON.parse(listed.stdout), [{
    name: "work",
    repositories: 0,
    changes: 0,
    is_git_repository: true,
    has_upstream: false,
  }]);
  assert.ok(!listed.stdout.includes(volume));
});

test("init registers an existing Git repository without changing its history", async () => {
  const root = await fixture();
  const existing = join(outside, "existing");
  await mkdir(existing);
  await writeFile(join(existing, "keep.txt"), "keep\n");
  git(existing, "init", "--quiet", "--initial-branch=main");
  git(existing, "add", "keep.txt");
  git(existing, "commit", "--quiet", "-m", "existing");
  const head = git(existing, "rev-parse", "HEAD");

  const result = await run(root, ["init", "private", existing]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(git(existing, "rev-parse", "HEAD"), head);
  assert.equal(await readFile(join(existing, "keep.txt"), "utf8"), "keep\n");
  assert.deepEqual(JSON.parse((await run(root, ["volumes", "--json"])).stdout), [{
    name: "private",
    repositories: 0,
    changes: 0,
    is_git_repository: true,
    has_upstream: false,
  }]);
});

test("new requires a volume for two unknown repositories and keeps known repositories in place", async () => {
  const root = await fixture();
  await run(root, ["init", "work"]);
  await run(root, ["init", "private"]);

  const ambiguous = await run(root, ["new", "PIC", "--repo", "pi-config", "--slug", "first", "--title", "First"]);
  assert.equal(ambiguous.status, 1, ambiguous.stdout + ambiguous.stderr);
  assert.match(ambiguous.stderr, /registered volumes: work, private/);

  const first = await run(root, ["new", "HCF", "--repo", "herdr-config", "--slug", "first", "--title", "First", "--volume", "private", "--json"]);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.equal(JSON.parse(first.stdout).volume, "private");

  const wrongVolume = await run(root, ["new", "HCF", "--repo", "herdr-config", "--slug", "second", "--title", "Second", "--volume", "work"]);
  assert.equal(wrongVolume.status, 1, wrongVolume.stdout + wrongVolume.stderr);
  assert.match(wrongVolume.stderr, /belongs to volume 'private'/);

  const second = await run(root, ["new", "HCF", "--repo", "herdr-config", "--slug", "second", "--title", "Second", "--json"]);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.equal(JSON.parse(second.stdout).volume, "private");

  const work = await run(root, ["new", "PIC", "--repo", "pi-config", "--slug", "first", "--title", "First", "--volume", "work", "--json"]);
  assert.equal(work.status, 0, work.stdout + work.stderr);
  assert.equal(JSON.parse(work.stdout).volume, "work");

  const next = await run(root, ["next", "PIC", "--repo", "pi-config", "--slug", "second", "--volume", "work", "--json"]);
  assert.equal(next.status, 0, next.stdout + next.stderr);
  assert.deepEqual(JSON.parse(next.stdout), {
    key: "PIC",
    next: "PIC-0002",
    volume: "work",
    path: "pi-config/PIC-0002-second",
  });

  const volumes = JSON.parse((await run(root, ["volumes", "--json"])).stdout) as Array<{
    name: string;
    repositories: number;
    changes: number;
  }>;
  assert.deepEqual(volumes.map(({ name, repositories, changes }) => [name, repositories, changes]), [
    ["work", 1, 1],
    ["private", 1, 2],
  ]);
  assert.ok(!JSON.stringify(volumes).includes(root));

  const records = JSON.parse((await run(root, ["list", "--json"])).stdout) as Array<{
    volume: string;
    id: string;
    documents: { spec: { path: string } };
  }>;
  assert.deepEqual(records.map(({ volume, id, documents }) => [volume, id, documents.spec.path]), [
    ["private", "HCF-0001", "herdr-config/HCF-0001-first/spec.md"],
    ["private", "HCF-0002", "herdr-config/HCF-0002-second/spec.md"],
    ["work", "PIC-0001", "pi-config/PIC-0001-first/spec.md"],
  ]);
  const workRecords = JSON.parse((await run(root, ["list", "--volume", "work", "--json"])).stdout) as Array<{ volume: string }>;
  assert.deepEqual(workRecords.map(({ volume }) => volume), ["work"]);
});
