import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, test } from "node:test";
import { bareRemote, cloneRemote, git, put } from "./helpers/git.ts";
import { registryEnv, registryPath } from "./helpers/registry.ts";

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
    env: { ...process.env, ...registryEnv(root), ...env },
    encoding: "utf8",
  });
}

test("init without a path fails with usage and changes nothing", async () => {
  const root = await fixture();
  const before = await readdir(outside, { recursive: true });
  for (const args of [
    ["init", "work"],
    ["init", "work", "--json"],
  ]) {
    const result = await run(root, args);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    if (args.includes("--json")) {
      const { error } = JSON.parse(result.stdout);
      assert.equal(error.code, "usage");
      assert.match(error.message, /<path>/);
    } else assert.match(result.stderr, /^ERROR: init requires <name> <path>/);
  }
  await assert.rejects(stat(registryPath(root)), { code: "ENOENT" });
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
  const registered = await readFile(registryPath(root), "utf8");
  assert.equal(registered, `[volumes]\nwork = ${JSON.stringify(volume)}\n`);

  const listed = await run(root, ["volumes", "--json"]);
  assert.equal(listed.status, 0, listed.stdout + listed.stderr);
  assert.deepEqual(JSON.parse(listed.stdout), [
    {
      name: "work",
      repositories: 0,
      changes: 0,
      is_git_repository: true,
      has_upstream: false,
      sync: { state: "none", ahead: null, behind: null, last_fetch_seconds_ago: null },
      inside_logbook_root: false,
    },
  ]);
  assert.ok(!listed.stdout.includes(volume));
  assert.equal((await run(root, ["volumes"])).stdout, "work repositories=0 changes=0 git=yes upstream=no\n");
});

test("clone registers a remote volume and reports errors without leaving a target", async () => {
  const root = await fixture();
  const remote = await bareRemote(outside);
  const volume = join(outside, "copy");

  const missingRemote = await run(root, ["clone", "copy", volume, "--json"]);
  assert.equal(missingRemote.status, 1);
  assert.equal(JSON.parse(missingRemote.stdout).error.code, "usage");

  const cloned = await run(root, ["clone", "copy", volume, "--remote", remote]);
  assert.equal(cloned.status, 0, cloned.stdout + cloned.stderr);
  assert.equal(cloned.stdout, "Cloned volume copy\n");
  assert.equal(git(volume, "rev-parse", "--abbrev-ref", "@{upstream}"), "origin/main");
  assert.equal(JSON.parse((await run(root, ["volumes", "--json"])).stdout)[0].has_upstream, true);

  const nonEmpty = join(outside, "non-empty");
  await mkdir(nonEmpty);
  await writeFile(join(nonEmpty, "keep.txt"), "keep\n");
  const refused = await run(root, ["clone", "occupied", nonEmpty, "--remote", remote, "--json"]);
  assert.equal(refused.status, 3, refused.stdout + refused.stderr);
  assert.equal(JSON.parse(refused.stdout).error.code, "volume-not-empty");
  assert.equal(await readFile(join(nonEmpty, "keep.txt"), "utf8"), "keep\n");

  const missing = join(outside, "missing.git");
  const failed = await run(root, ["clone", "failed", join(outside, "failed"), "--remote", missing, "--json"]);
  assert.equal(failed.status, 4, failed.stdout + failed.stderr);
  assert.equal(JSON.parse(failed.stdout).error.code, "remote-unreachable");
  await assert.rejects(stat(join(outside, "failed")), { code: "ENOENT" });
  const volumes = JSON.parse((await run(root, ["volumes", "--json"])).stdout);
  assert.deepEqual(
    volumes.map(({ name }: { name: string }) => name),
    ["copy"],
  );
});

test("init with remote pushes an empty-volume commit and refuses unsafe remotes", async () => {
  const root = await fixture();
  const emptyRemote = join(outside, "empty.git");
  git(outside, "init", "--quiet", "--bare", "--initial-branch=main", emptyRemote);
  const volume = join(outside, "work");
  const created = await run(root, ["init", "work", volume, "--remote", emptyRemote, "--json"]);
  assert.equal(created.status, 0, created.stdout + created.stderr);
  assert.deepEqual(JSON.parse(created.stdout), { name: "work" });
  assert.ok(git(emptyRemote, "for-each-ref", "--format=%(refname)").includes("refs/heads/"));
  assert.notEqual(git(volume, "rev-parse", "--abbrev-ref", "@{upstream}"), "");
  assert.equal(JSON.parse((await run(root, ["volumes", "--json"])).stdout)[0].has_upstream, true);

  const seededRemote = await bareRemote(outside, "seeded.git");
  const hasCommits = await run(root, ["init", "seeded", join(outside, "seeded"), "--remote", seededRemote, "--json"]);
  assert.equal(hasCommits.status, 3, hasCommits.stdout + hasCommits.stderr);
  assert.equal(JSON.parse(hasCommits.stdout).error.code, "remote-has-commits");
  assert.match(JSON.parse(hasCommits.stdout).error.message, /logbook clone/);
  await assert.rejects(stat(join(outside, "seeded")), { code: "ENOENT" });

  const otherRemote = join(outside, "other.git");
  git(outside, "init", "--quiet", "--bare", "--initial-branch=main", otherRemote);
  const existing = join(outside, "existing");
  await mkdir(existing);
  git(existing, "init", "--quiet", "--initial-branch=main");
  git(existing, "remote", "add", "origin", "another-remote");
  const mismatch = await run(root, ["init", "existing", existing, "--remote", otherRemote, "--json"]);
  assert.equal(mismatch.status, 3, mismatch.stdout + mismatch.stderr);
  assert.equal(JSON.parse(mismatch.stdout).error.code, "remote-mismatch");
  assert.equal(git(existing, "remote", "get-url", "origin"), "another-remote");
  const names = JSON.parse((await run(root, ["volumes", "--json"])).stdout).map(({ name }: { name: string }) => name);
  assert.deepEqual(names, ["work"]);
});

test("clones changes and pushes an initialized volume and its first new change", async () => {
  const root = await fixture();
  const sourceRemote = await bareRemote(outside, "source.git", { "sample-repo": "ABC" });
  const seed = cloneRemote(sourceRemote, join(outside, "edit-source"));
  const change = "sample-repo/ABC-0001-seed";
  await put(join(seed, change, "spec.md"), "---\nstatus: draft\n---\n\n# Seed\n");
  await put(join(seed, change, "plan.md"), "---\nstatus: draft\n---\n\n# Seed plan\n");
  git(seed, "add", ".");
  git(seed, "commit", "--quiet", "-m", "seed change");
  git(seed, "push", "--quiet");

  const clonedVolume = join(outside, "copy");
  const cloned = await run(root, ["clone", "copy", clonedVolume, "--remote", sourceRemote, "--json"]);
  assert.equal(cloned.status, 0, cloned.stdout + cloned.stderr);
  assert.equal(JSON.parse(cloned.stdout).name, "copy");
  assert.equal(git(clonedVolume, "rev-parse", "--abbrev-ref", "@{upstream}"), "origin/main");
  const checked = await run(root, ["check", "--json"]);
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  assert.equal(JSON.parse(checked.stdout).ok, true);
  const changes = JSON.parse((await run(root, ["list", "--volume", "copy", "--json"])).stdout);
  assert.deepEqual(
    changes.map(({ id }: { id: string }) => id),
    ["ABC-0001"],
  );

  const initRemote = join(outside, "initialized.git");
  git(outside, "init", "--quiet", "--bare", "--initial-branch=main", initRemote);
  const initializedVolume = join(outside, "initialized");
  const initialized = await run(root, ["init", "initialized", initializedVolume, "--remote", initRemote, "--json"]);
  assert.equal(initialized.status, 0, initialized.stdout + initialized.stderr);
  const summaries = JSON.parse((await run(root, ["volumes", "--json"])).stdout);
  assert.deepEqual(
    summaries.map(({ name, has_upstream }: { name: string; has_upstream: boolean }) => [name, has_upstream]),
    [
      ["copy", true],
      ["initialized", true],
    ],
  );

  const key = await run(root, ["key", "add", "XYZ", "--repo", "new-repo", "--volume", "initialized"]);
  assert.equal(key.status, 0, key.stdout + key.stderr);
  const created = await run(root, [
    "new",
    "XYZ",
    "--repo",
    "new-repo",
    "--slug",
    "first",
    "--title",
    "First change",
    "--volume",
    "initialized",
    "--json",
  ]);
  assert.equal(created.status, 0, created.stdout + created.stderr);
  assert.equal(JSON.parse(created.stdout).id, "XYZ-0001");

  const remoteRef = git(initRemote, "for-each-ref", "--format=%(refname)").split("\n")[0];
  assert.ok(remoteRef);
  assert.equal(git(initRemote, "rev-parse", remoteRef), git(initializedVolume, "rev-parse", "HEAD"));
});

test("init resolves a relative path against the current directory and stores it absolute", async () => {
  const root = await fixture();
  const current = join(outside, "current");
  await mkdir(current);
  const result = spawnSync(process.execPath, [join(root, "scripts", "logbook.ts"), "init", "work", "../data/work"], {
    cwd: current,
    env: { ...process.env, ...registryEnv(root) },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const volume = resolve(await realpath(current), "../data/work");
  assert.equal(volume, resolve(await realpath(outside), "data", "work"));
  assert.equal(git(volume, "rev-parse", "--is-inside-work-tree"), "true");
  assert.equal(await readFile(registryPath(root), "utf8"), `[volumes]\nwork = ${JSON.stringify(volume)}\n`);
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
  assert.deepEqual(JSON.parse((await run(root, ["volumes", "--json"])).stdout), [
    {
      name: "private",
      repositories: 0,
      changes: 0,
      is_git_repository: true,
      has_upstream: false,
      sync: { state: "none", ahead: null, behind: null, last_fetch_seconds_ago: null },
      inside_logbook_root: false,
    },
  ]);
});

test("volumes flags a registered volume inside the Logbook root and still serves it", async () => {
  const root = await fixture();
  const inside = join(root, "nested", "inside");
  await mkdir(inside, { recursive: true });
  git(inside, "init", "--quiet", "--initial-branch=main");
  assert.equal((await run(root, ["init", "outside", join(outside, "outside")])).status, 0);
  await writeFile(
    registryPath(root),
    `${await readFile(registryPath(root), "utf8")}inside = ${JSON.stringify(inside)}\n`,
  );

  const listed = await run(root, ["volumes", "--json"]);
  assert.equal(listed.status, 0, listed.stdout + listed.stderr);
  const none = { state: "none", ahead: null, behind: null, last_fetch_seconds_ago: null };
  assert.deepEqual(JSON.parse(listed.stdout), [
    {
      name: "outside",
      repositories: 0,
      changes: 0,
      is_git_repository: true,
      has_upstream: false,
      sync: none,
      inside_logbook_root: false,
    },
    {
      name: "inside",
      repositories: 0,
      changes: 0,
      is_git_repository: true,
      has_upstream: false,
      sync: none,
      inside_logbook_root: true,
    },
  ]);
  assert.equal(
    (await run(root, ["volumes"])).stdout,
    [
      "outside repositories=0 changes=0 git=yes upstream=no",
      "inside repositories=0 changes=0 git=yes upstream=no",
      "WARNING: volume inside lies inside the Logbook root; a volume must lie outside it",
      "",
    ].join("\n"),
  );

  assert.equal((await run(root, ["key", "add", "INS", "--repo", "inside-repo", "--volume", "inside"])).status, 0);
  const created = await run(root, [
    "new",
    "INS",
    "--repo",
    "inside-repo",
    "--slug",
    "first",
    "--title",
    "First",
    "--json",
  ]);
  assert.equal(created.status, 0, created.stdout + created.stderr);
  assert.equal(JSON.parse(created.stdout).volume, "inside");
  const records = JSON.parse((await run(root, ["list", "--volume", "inside", "--json"])).stdout) as Array<{
    id: string;
  }>;
  assert.deepEqual(
    records.map(({ id }) => id),
    ["INS-0001"],
  );
});

test("new requires a volume for two unknown repositories and keeps known repositories in place", async () => {
  const root = await fixture();
  await run(root, ["init", "work", join(outside, "work")]);
  await run(root, ["init", "private", join(outside, "private")]);

  const ambiguous = await run(root, ["new", "PIC", "--repo", "pi-config", "--slug", "first", "--title", "First"]);
  assert.equal(ambiguous.status, 1, ambiguous.stdout + ambiguous.stderr);
  assert.match(ambiguous.stderr, /registered volumes: work, private/);

  assert.equal((await run(root, ["key", "add", "HCF", "--repo", "herdr-config", "--volume", "private"])).status, 0);
  const first = await run(root, [
    "new",
    "HCF",
    "--repo",
    "herdr-config",
    "--slug",
    "first",
    "--title",
    "First",
    "--volume",
    "private",
    "--json",
  ]);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.equal(JSON.parse(first.stdout).volume, "private");

  const wrongVolume = await run(root, [
    "new",
    "HCF",
    "--repo",
    "herdr-config",
    "--slug",
    "second",
    "--title",
    "Second",
    "--volume",
    "work",
  ]);
  assert.equal(wrongVolume.status, 3, wrongVolume.stdout + wrongVolume.stderr);
  assert.match(wrongVolume.stderr, /belongs to volume 'private'/);

  const second = await run(root, [
    "new",
    "HCF",
    "--repo",
    "herdr-config",
    "--slug",
    "second",
    "--title",
    "Second",
    "--json",
  ]);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.equal(JSON.parse(second.stdout).volume, "private");

  assert.equal((await run(root, ["key", "add", "PIC", "--repo", "pi-config", "--volume", "work"])).status, 0);
  const work = await run(root, [
    "new",
    "PIC",
    "--repo",
    "pi-config",
    "--slug",
    "first",
    "--title",
    "First",
    "--volume",
    "work",
    "--json",
  ]);
  assert.equal(work.status, 0, work.stdout + work.stderr);
  assert.equal(JSON.parse(work.stdout).volume, "work");

  const next = await run(root, [
    "next",
    "PIC",
    "--repo",
    "pi-config",
    "--slug",
    "second",
    "--volume",
    "work",
    "--json",
  ]);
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
  assert.deepEqual(
    volumes.map(({ name, repositories, changes }) => [name, repositories, changes]),
    [
      ["work", 1, 1],
      ["private", 1, 2],
    ],
  );
  assert.ok(!JSON.stringify(volumes).includes(root));

  const records = JSON.parse((await run(root, ["list", "--json"])).stdout) as Array<{
    volume: string;
    id: string;
    documents: { spec: { path: string } };
  }>;
  assert.deepEqual(
    records.map(({ volume, id, documents }) => [volume, id, documents.spec.path]),
    [
      ["private", "HCF-0001", "herdr-config/HCF-0001-first/spec.md"],
      ["private", "HCF-0002", "herdr-config/HCF-0002-second/spec.md"],
      ["work", "PIC-0001", "pi-config/PIC-0001-first/spec.md"],
    ],
  );
  const workRecords = JSON.parse((await run(root, ["list", "--volume", "work", "--json"])).stdout) as Array<{
    volume: string;
  }>;
  assert.deepEqual(
    workRecords.map(({ volume }) => volume),
    ["work"],
  );
});

const OLD = (volume: string) => `[volumes]\nold = ${JSON.stringify(volume)}\n`;

test("init writes the registry under an absolute XDG_CONFIG_HOME and nothing under the Logbook root", async () => {
  const root = await fixture();
  const config = join(outside, "xdg");
  const volume = join(outside, "work");
  const result = await run(root, ["init", "work", volume], { XDG_CONFIG_HOME: config });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(
    await readFile(join(config, "nautilus-logbook", "volumes.toml"), "utf8"),
    `[volumes]\nwork = ${JSON.stringify(volume)}\n`,
  );
  await assert.rejects(stat(join(root, "local")), { code: "ENOENT" });
});

test("init falls back to $HOME/.config when XDG_CONFIG_HOME is unset or relative", async () => {
  const root = await fixture();
  const home = join(outside, "home");
  await mkdir(home);
  for (const [name, xdg] of [
    ["unset", undefined],
    ["relative", "relative/config"],
  ] as const) {
    const env: NodeJS.ProcessEnv = { HOME: home };
    if (xdg === undefined) env.XDG_CONFIG_HOME = undefined;
    else env.XDG_CONFIG_HOME = xdg;
    const result = await run(root, ["init", name, join(outside, name)], env);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
  const registered = await readFile(join(home, ".config", "nautilus-logbook", "volumes.toml"), "utf8");
  assert.equal(
    registered,
    `[volumes]\nunset = ${JSON.stringify(join(outside, "unset"))}\nrelative = ${JSON.stringify(join(outside, "relative"))}\n`,
  );
  await assert.rejects(stat(join(root, "relative")), { code: "ENOENT" });
  await assert.rejects(stat(join(root, "local")), { code: "ENOENT" });
});

test("copies the old registry once with a single warning and leaves the old file unchanged", async () => {
  const root = await fixture();
  const volume = join(outside, "old-volume");
  await mkdir(volume);
  git(volume, "init", "--quiet", "--initial-branch=main");
  await mkdir(join(root, "local"));
  const old = OLD(volume);
  await writeFile(join(root, "local", "volumes.toml"), old);

  const first = await run(root, ["volumes", "--json"]);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.deepEqual(
    JSON.parse(first.stdout).map((entry: { name: string }) => entry.name),
    ["old"],
  );
  assert.equal(first.stderr.match(/WARNING/g)?.length, 1, first.stderr);
  assert.ok(first.stderr.includes(registryPath(root)), first.stderr);
  assert.equal(await readFile(registryPath(root), "utf8"), old);
  assert.equal(await readFile(join(root, "local", "volumes.toml"), "utf8"), old);

  const second = await run(root, ["volumes", "--json"]);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.equal(second.stderr, "");
});

test("lists only the new registry's volumes, without a warning, when both files exist", async () => {
  const root = await fixture();
  for (const name of ["old", "new"]) {
    await mkdir(join(outside, name));
    git(join(outside, name), "init", "--quiet", "--initial-branch=main");
  }
  await mkdir(join(root, "local"));
  await writeFile(join(root, "local", "volumes.toml"), OLD(join(outside, "old")));
  await mkdir(dirname(registryPath(root)), { recursive: true });
  await writeFile(registryPath(root), `[volumes]\nnew = ${JSON.stringify(join(outside, "new"))}\n`);

  const listed = await run(root, ["volumes", "--json"]);
  assert.equal(listed.status, 0, listed.stdout + listed.stderr);
  assert.deepEqual(
    JSON.parse(listed.stdout).map((entry: { name: string }) => entry.name),
    ["new"],
  );
  assert.equal(listed.stderr, "");
});
