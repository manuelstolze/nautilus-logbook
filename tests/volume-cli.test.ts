import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, test } from "node:test";
import { bareRemote, git } from "./helpers/git.ts";

const PROJECT_ROOT = resolve(import.meta.dirname, "..");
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

function run(root: string, args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [join(root, "scripts", "logbook.ts"), ...args], {
    cwd: outside,
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
}

test("init without a path fails with usage and changes nothing", async () => {
  const root = await fixture();
  const before = await readdir(outside, { recursive: true });
  for (const args of [["init", "work"], ["init", "work", "--json"]]) {
    const result = await run(root, args);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    if (args.includes("--json")) {
      const { error } = JSON.parse(result.stdout);
      assert.equal(error.code, "usage");
      assert.match(error.message, /<path>/);
    } else assert.match(result.stderr, /^ERROR: init requires <name> <path>/);
  }
  await assert.rejects(stat(join(root, "local", "volumes.toml")), { code: "ENOENT" });
  assert.deepEqual(await readdir(outside, { recursive: true }), before);
});

test("init creates an uncommitted volume and volumes lists it without a path", async () => {
  const root = await fixture();
  const volume = join(outside, "work");
  const created = await run(root, ["init", "work", volume, "--json"]);
  assert.equal(created.status, 0, created.stdout + created.stderr);
  assert.deepEqual(JSON.parse(created.stdout), { name: "work" });
  const invalid = await run(root, ["init", "Bad_Name", join(outside, "bad")]);
  assert.equal(invalid.status, 1, invalid.stdout + invalid.stderr);
  const duplicate = await run(root, ["init", "work", join(outside, "other")]);
  assert.equal(duplicate.status, 3, duplicate.stdout + duplicate.stderr);

  assert.equal(git(volume, "rev-parse", "--is-inside-work-tree"), "true");
  assert.throws(() => git(volume, "rev-parse", "HEAD"));
  const registered = await readFile(join(root, "local", "volumes.toml"), "utf8");
  assert.equal(registered, `[volumes]\nwork = ${JSON.stringify(volume)}\n`);

  const listed = await run(root, ["volumes", "--json"]);
  assert.equal(listed.status, 0, listed.stdout + listed.stderr);
  assert.deepEqual(JSON.parse(listed.stdout), [{
    name: "work",
    repositories: 0,
    changes: 0,
    is_git_repository: true,
    has_upstream: false,
    sync: { state: "none", ahead: null, behind: null, last_fetch_seconds_ago: null },
  }]);
  assert.ok(!listed.stdout.includes(volume));
  assert.equal((await run(root, ["volumes"])).stdout, "work repositories=0 changes=0 git=yes upstream=no\n");
});

test("init resolves a relative path against the current directory and stores it absolute", async () => {
  const root = await fixture();
  const current = join(outside, "current");
  await mkdir(current);
  const result = spawnSync(process.execPath, [join(root, "scripts", "logbook.ts"), "init", "work", "../data/work"], { cwd: current, encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const volume = resolve(current, "../data/work");
  assert.equal(volume, join(outside, "data", "work"));
  assert.equal(git(volume, "rev-parse", "--is-inside-work-tree"), "true");
  assert.equal(await readFile(join(root, "local", "volumes.toml"), "utf8"), `[volumes]\nwork = ${JSON.stringify(volume)}\n`);
});

test("volumes reports off from local data without contacting the remote", async () => {
  const root = await fixture();
  const remote = await bareRemote(outside);
  const volume = join(outside, "volume");
  git(outside, "clone", "--quiet", "--branch", "main", remote, volume);
  git(volume, "fetch", "--quiet");
  assert.equal((await run(root, ["init", "private", volume])).status, 0);
  const fetchHead = join(volume, ".git", "FETCH_HEAD");
  const before = (await stat(fetchHead)).mtimeMs;
  git(volume, "remote", "set-url", "origin", join(outside, "missing.git"));

  const result = await run(root, ["volumes", "--json"], { NAUTILUS_LOGBOOK_SYNC_INTERVAL: "off" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const [listed] = JSON.parse(result.stdout);
  assert.deepEqual(listed.sync, {
    state: "off",
    ahead: 0,
    behind: 0,
    last_fetch_seconds_ago: listed.sync.last_fetch_seconds_ago,
  });
  assert.equal(typeof listed.sync.last_fetch_seconds_ago, "number");
  assert.equal((await stat(fetchHead)).mtimeMs, before);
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
    sync: { state: "none", ahead: null, behind: null, last_fetch_seconds_ago: null },
  }]);
});

test("new requires a volume for two unknown repositories and keeps known repositories in place", async () => {
  const root = await fixture();
  await run(root, ["init", "work", join(outside, "work")]);
  await run(root, ["init", "private", join(outside, "private")]);

  const ambiguous = await run(root, ["new", "PIC", "--repo", "pi-config", "--slug", "first", "--title", "First"]);
  assert.equal(ambiguous.status, 1, ambiguous.stdout + ambiguous.stderr);
  assert.match(ambiguous.stderr, /registered volumes: work, private/);

  assert.equal((await run(root, ["key", "add", "HCF", "--repo", "herdr-config", "--volume", "private"])).status, 0);
  const first = await run(root, ["new", "HCF", "--repo", "herdr-config", "--slug", "first", "--title", "First", "--volume", "private", "--json"]);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.equal(JSON.parse(first.stdout).volume, "private");

  const wrongVolume = await run(root, ["new", "HCF", "--repo", "herdr-config", "--slug", "second", "--title", "Second", "--volume", "work"]);
  assert.equal(wrongVolume.status, 3, wrongVolume.stdout + wrongVolume.stderr);
  assert.match(wrongVolume.stderr, /belongs to volume 'private'/);

  const second = await run(root, ["new", "HCF", "--repo", "herdr-config", "--slug", "second", "--title", "Second", "--json"]);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.equal(JSON.parse(second.stdout).volume, "private");

  assert.equal((await run(root, ["key", "add", "PIC", "--repo", "pi-config", "--volume", "work"])).status, 0);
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
