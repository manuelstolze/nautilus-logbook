import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { git, keyRecordText } from "./helpers/git.ts";
import { registryEnv, registryPath } from "./helpers/registry.ts";

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_SCRIPT = join(PROJECT_ROOT, "scripts", "logbook.ts");
const VOLUME_DIR = join("local", "volumes", "private");

type Fixture = {
  root: string;
  script: string;
  outside: string;
};

async function createFixture(): Promise<Fixture> {
  const temp = await mkdtemp(join(tmpdir(), "logbook-test-"));
  const root = join(temp, "logbook");
  const script = join(root, "scripts", "logbook.ts");
  await mkdir(join(root, "scripts"), { recursive: true });
  await copyFile(SOURCE_SCRIPT, script);
  const copySources = async (from: string, to: string): Promise<void> => {
    await mkdir(to, { recursive: true });
    for (const entry of await readdir(from, { withFileTypes: true })) {
      if (entry.isDirectory()) await copySources(join(from, entry.name), join(to, entry.name));
      else await copyFile(join(from, entry.name), join(to, entry.name));
    }
  };
  await copySources(join(PROJECT_ROOT, "src"), join(root, "src"));
  await copySources(join(PROJECT_ROOT, "bin"), join(root, "bin"));
  await copyFile(join(PROJECT_ROOT, "package.json"), join(root, "package.json"));
  await copySources(join(PROJECT_ROOT, "templates"), join(root, "templates"));
  const volume = join(root, VOLUME_DIR);
  await mkdir(volume, { recursive: true });
  git(volume, "init", "--quiet", "--initial-branch=main");
  git(volume, "commit", "--quiet", "--allow-empty", "-m", "start");
  await mkdir(join(volume, "demo-repo"));
  await writeFile(join(volume, "demo-repo", "repository.toml"), keyRecordText("NBR"));
  await mkdir(dirname(registryPath(root)), { recursive: true });
  await writeFile(registryPath(root), `[volumes]\nprivate = ${JSON.stringify(volume)}\n`);
  return { root, script, outside: temp };
}

async function addRepository(fixture: Fixture, repository: string): Promise<string> {
  const path = join(fixture.root, VOLUME_DIR, repository);
  await mkdir(path, { recursive: true });
  return path;
}

async function addChange(
  fixture: Fixture,
  options: {
    repository?: string;
    folder?: string;
    spec?: string;
    plan?: string;
    tasks?: string;
  } = {},
): Promise<string> {
  const repository = options.repository ?? "demo-repo";
  const folder = options.folder ?? "NBR-0001-first-change";
  const change = join(fixture.root, VOLUME_DIR, repository, folder);
  await mkdir(change, { recursive: true });
  // A repository gets a key record with the key of its first change folder.
  const key = /^([A-Z][A-Z0-9]{2,4})-[0-9]{4}-/.exec(folder)?.[1];
  const record = join(fixture.root, VOLUME_DIR, repository, "repository.toml");
  if (key !== undefined && !existsSync(record)) await writeFile(record, keyRecordText(key));
  await writeFile(join(change, "spec.md"), `---\n${options.spec ?? "status: draft"}\n---\n\n# Specification\n`);
  await writeFile(join(change, "plan.md"), `---\n${options.plan ?? "status: draft"}\n---\n\n# Plan\n`);
  if (options.tasks !== undefined) {
    await writeFile(join(change, "tasks.md"), `---\n${options.tasks}\n---\n\n# Tasks\n`);
  }
  return change;
}

function runCli(fixture: Fixture, args: string[], extraEnv: NodeJS.ProcessEnv = {}) {
  const env = { ...process.env, ...registryEnv(fixture.root), ...extraEnv };
  if (!("NAUTILUS_CHARTS" in extraEnv)) delete env.NAUTILUS_CHARTS;
  if (!("NAUTILUS_HOME" in extraEnv)) delete env.NAUTILUS_HOME;
  return spawnSync(process.execPath, [fixture.script, ...args], {
    cwd: fixture.outside,
    env,
    encoding: "utf8",
  });
}

async function checkErrors(fixture: Fixture): Promise<string[]> {
  const result = runCli(fixture, ["check", "--json"]);
  const output = JSON.parse(result.stdout) as { ok: boolean; errors: string[] };
  assert.equal(result.status, 3, result.stdout + result.stderr);
  assert.equal(output.ok, false);
  return output.errors;
}

async function snapshotDirectory(path: string): Promise<string[]> {
  const entries = await readdir(path, { withFileTypes: true });
  const snapshot: string[] = [];
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) {
      snapshot.push(`${child}/`);
      snapshot.push(...(await snapshotDirectory(child)));
    } else snapshot.push(`${child}:${(await readFile(child)).toString("base64")}`);
  }
  return snapshot;
}

async function withFixture(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const fixture = await createFixture();
  try {
    await run(fixture);
  } finally {
    await rm(fixture.outside, { recursive: true, force: true });
  }
}

test("importing logbook does not run the CLI", () => {
  const result = spawnSync(process.execPath, ["--eval", `import ${JSON.stringify(SOURCE_SCRIPT)};`], {
    cwd: PROJECT_ROOT,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "");
});

test("view is an unknown command", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture);
    const before = await snapshotDirectory(fixture.root);
    const result = runCli(fixture, ["view"]);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.stderr.trim(), "ERROR: unknown command: view");
    assert.equal(result.stdout, "");
    assert.deepEqual(await snapshotDirectory(fixture.root), before);
  });
});

test("empty Logbook passes check", async () => {
  await withFixture(async (fixture) => {
    const result = runCli(fixture, ["check"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.trim(), "OK: Logbook is valid");
  });
});

test("a Logbook without registered volumes behaves as empty", async () => {
  await withFixture(async (fixture) => {
    await rm(join(fixture.root, VOLUME_DIR), { recursive: true });
    await rm(registryPath(fixture.root), { force: true });

    const list = runCli(fixture, ["list", "--json"]);
    assert.equal(list.status, 0, list.stdout + list.stderr);
    assert.deepEqual(JSON.parse(list.stdout), []);

    const next = runCli(fixture, ["next", "NLO"]);
    assert.equal(next.status, 3, next.stdout + next.stderr);
    assert.match(next.stderr, /^ERROR: no key record holds key 'NLO'/);

    const show = runCli(fixture, ["show", "NLO-0001"]);
    assert.equal(show.status, 2, show.stdout + show.stderr);
    assert.ok(show.stderr.includes("change not found"), show.stderr);

    const check = runCli(fixture, ["check", "--json"]);
    assert.equal(check.status, 0, check.stdout + check.stderr);
    const output = JSON.parse(check.stdout) as { ok: boolean; errors: string[]; warnings: string[] };
    assert.equal(output.ok, true);
    assert.deepEqual(output.errors, []);
    assert.equal(output.warnings.length, 1);
    assert.match(output.warnings[0], /no volumes are registered/);
    assert.ok(output.warnings[0].includes("logbook init <name> <path>"), output.warnings[0]);

    const text = runCli(fixture, ["check"]);
    assert.equal(text.status, 0, text.stdout + text.stderr);
    assert.match(
      text.stdout,
      /^WARNING: no volumes are registered\. Create one with: logbook init <name> <path>\nOK: Logbook is valid\n$/,
    );
  });
});

test("check warns when a volume is not a Git repository", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture);
    await rm(join(fixture.root, VOLUME_DIR, ".git"), { recursive: true });
    const result = runCli(fixture, ["check", "--json"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const output = JSON.parse(result.stdout) as { ok: boolean; errors: string[]; warnings: string[] };
    assert.equal(output.ok, true);
    assert.deepEqual(output.errors, []);
    assert.equal(output.warnings.length, 1);
    assert.match(output.warnings[0], /volume 'private' is not a Git repository/);

    await writeFile(join(fixture.root, VOLUME_DIR, ".git"), "gitdir: elsewhere\n");
    const linked = runCli(fixture, ["check", "--json"]);
    assert.equal(linked.status, 0, linked.stdout + linked.stderr);
    assert.deepEqual(JSON.parse(linked.stdout), {
      ok: true,
      errors: [],
      warnings: ["volume 'private' is not a Git repository"],
    });
  });
});

test("check reports a folder name that does not match", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { folder: "bad-name" });
    assert.ok((await checkErrors(fixture)).some((error) => error.includes("invalid change folder name")));
  });
});

test("check reports a duplicate change ID across repositories", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { folder: "NBR-0001-first" });
    await addChange(fixture, { folder: "NBR-0001-second" });
    assert.ok(
      (await checkErrors(fixture)).some((error) =>
        error.includes("change ID 'NBR-0001' is used by more than one change folder"),
      ),
    );
  });
});

test("valid Logbook passes check without any environment setup", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture);
    const result = runCli(fixture, ["check", "--json"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { ok: true, errors: [], warnings: [] });
  });
});

test("valid Logbook ignores Nautilus environment variables", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture);
    const result = runCli(fixture, ["check", "--json"], {
      NAUTILUS_HOME: join(fixture.outside, "home-without-other-modules"),
      NAUTILUS_CHARTS: join(fixture.outside, "missing"),
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { ok: true, errors: [], warnings: [] });
  });
});

test("check accepts tool folder names as repository IDs inside changes", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { repository: "docs", folder: "NDC-0001-x" });
    await addChange(fixture, { repository: "scripts", folder: "NSC-0001-x" });
    const result = runCli(fixture, ["check", "--json"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { ok: true, errors: [], warnings: [] });
    const records = JSON.parse(runCli(fixture, ["list", "--json"]).stdout) as Array<{ path: string }>;
    assert.deepEqual(
      records.map(({ path }) => path),
      ["docs/NDC-0001-x", "scripts/NSC-0001-x"],
    );
  });
});

test("next and show reject invalid keys and change IDs", async () => {
  await withFixture(async (fixture) => {
    const invalidKey = runCli(fixture, ["next", "nbr"]);
    assert.equal(invalidKey.status, 1, invalidKey.stdout + invalidKey.stderr);
    assert.ok(invalidKey.stderr.includes("expected <KEY>"), invalidKey.stderr);

    const shortKey = runCli(fixture, ["next", "NB", "--json"]);
    assert.equal(shortKey.status, 1, shortKey.stdout + shortKey.stderr);
    assert.equal(JSON.parse(shortKey.stdout).error.message, "invalid repository key: NB (expected <KEY>)");

    const oldForm = runCli(fixture, ["show", "demo-repo/0001"]);
    assert.equal(oldForm.status, 1, oldForm.stdout + oldForm.stderr);
    assert.ok(oldForm.stderr.includes("<KEY>-<NNNN>"), oldForm.stderr);

    const invalidId = runCli(fixture, ["show", "nbr-0001"]);
    assert.notEqual(invalidId.status, 0, invalidId.stdout + invalidId.stderr);
    assert.ok(invalidId.stderr.includes("<KEY>-<NNNN>"), invalidId.stderr);
  });
});

test("check reports a repository folder name that is not kebab-case", async () => {
  await withFixture(async (fixture) => {
    await mkdir(join(fixture.root, VOLUME_DIR, "Bad_Repo"));
    const errors = await checkErrors(fixture);
    assert.ok(errors.some((error) => error.includes("invalid repository folder name") && error.includes("Bad_Repo")));
  });
});

test("check accepts any kebab-case repository folder name", async () => {
  await withFixture(async (fixture) => {
    await addRepository(fixture, "unknown-repo");
    await addChange(fixture, { repository: "unknown-repo", folder: "UNK-0001-x" });
    const result = runCli(fixture, ["check"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.trim(), "OK: Logbook is valid");
  });
});

test("check still checks change folders inside a badly named repository folder", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { repository: "Bad_Repo", folder: "bad-name" });
    const errors = await checkErrors(fixture);
    assert.ok(errors.some((error) => error.includes("invalid repository folder name") && error.includes("Bad_Repo")));
    assert.ok(
      errors.some((error) => error.includes("invalid change folder name") && error.includes("Bad_Repo/bad-name")),
    );
  });
});

test("check skips tool folders such as brand", async () => {
  await withFixture(async (fixture) => {
    await mkdir(join(fixture.root, "brand", "png"), { recursive: true });
    await writeFile(join(fixture.root, "brand", "logo.svg"), "<svg/>\n");
    const result = runCli(fixture, ["check"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout.trim(), "OK: Logbook is valid");
  });
});

test("check reports change folders in the old layout at the Logbook root", async () => {
  await withFixture(async (fixture) => {
    await mkdir(join(fixture.root, "demo-repo", "NBR-0001-x"), { recursive: true });
    await writeFile(join(fixture.root, "demo-repo", "NBR-0001-x", "spec.md"), "---\nstatus: draft\n---\n");
    const errors = await checkErrors(fixture);
    assert.deepEqual(errors, ["change folder outside volumes: demo-repo/NBR-0001-x; move it into a registered volume"]);
  });
});

test("check reports extra files and missing spec and plan", async () => {
  await withFixture(async (fixture) => {
    const change = join(fixture.root, VOLUME_DIR, "demo-repo", "NBR-0001-incomplete");
    await mkdir(change);
    await writeFile(join(change, "notes.md"), "extra");
    const errors = await checkErrors(fixture);
    assert.ok(errors.some((error) => error.includes("unexpected entry") && error.includes("notes.md")));
    assert.ok(errors.some((error) => error.includes("missing required document") && error.includes("spec.md")));
    assert.ok(errors.some((error) => error.includes("missing required document") && error.includes("plan.md")));
  });
});

test("check reports missing and malformed frontmatter", async () => {
  await withFixture(async (fixture) => {
    const change = await addChange(fixture);
    await writeFile(join(change, "spec.md"), "# no frontmatter\n");
    await writeFile(join(change, "plan.md"), "---\nstatus: draft\n");
    const errors = await checkErrors(fixture);
    assert.ok(errors.some((error) => error.includes("missing frontmatter opening")));
    assert.ok(errors.some((error) => error.includes("missing frontmatter closing")));
  });
});

test("check reports invalid status and unknown frontmatter fields", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { spec: "status: pending\nunknown: value" });
    const errors = await checkErrors(fixture);
    assert.ok(errors.some((error) => error.includes("invalid or missing status")));
    assert.ok(errors.some((error) => error.includes("unknown frontmatter field 'unknown'")));
  });
});

test("check requires approval and reason fields to match status", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { spec: "status: draft\napproved: 2026-03-01\nreason: not allowed" });
    const errors = await checkErrors(fixture);
    assert.ok(errors.some((error) => error.includes("approved is only allowed")));
    assert.ok(errors.some((error) => error.includes("reason is only allowed")));
  });
});

test("check requires a valid approval date and abandonment reason", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { spec: "status: approved\napproved: tomorrow" });
    assert.ok((await checkErrors(fixture)).some((error) => error.includes("valid YYYY-MM-DD date")));
    await addChange(fixture, { folder: "NBR-0002-abandoned", spec: "status: abandoned" });
    assert.ok((await checkErrors(fixture)).some((error) => error.includes("abandoned status requires a reason")));
  });
});

test("check reports specification and plan approval state mismatch", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, {
      spec: "status: approved\napproved: 2026-03-01",
      plan: "status: draft",
    });
    assert.ok((await checkErrors(fixture)).some((error) => error.includes("approval states differ")));
  });
});

test("check reports specification and plan approval date mismatch", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, {
      spec: "status: approved\napproved: 2026-03-01",
      plan: "status: approved\napproved: 2026-03-02",
    });
    assert.ok((await checkErrors(fixture)).some((error) => error.includes("approval dates differ")));
  });
});

test("approved task list requires an approved specification and plan", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { tasks: "status: approved\napproved: 2026-03-01" });
    assert.ok(
      (await checkErrors(fixture)).some((error) =>
        error.includes("task list requires an approved specification and plan"),
      ),
    );
  });
});

test("done specification requires an approved task list", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, {
      spec: "status: done\napproved: 2026-03-01",
      plan: "status: approved\napproved: 2026-03-01",
    });
    assert.ok(
      (await checkErrors(fixture)).some((error) => error.includes("done specification requires an approved task list")),
    );
  });
});

test("abandoned specification can keep an existing task list", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, {
      spec: "status: abandoned\nreason: The work is no longer needed.",
      plan: "status: approved\napproved: 2026-03-01",
      tasks: "status: approved\napproved: 2026-03-01",
    });
    const result = runCli(fixture, ["check", "--json"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { ok: true, errors: [], warnings: [] });
  });
});

test("done specification with approved plan and tasks passes", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, {
      spec: "status: done\napproved: 2026-03-01",
      plan: "status: approved\napproved: 2026-03-01",
      tasks: "status: approved\napproved: 2026-03-01",
    });
    const result = runCli(fixture, ["check", "--json"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { ok: true, errors: [], warnings: [] });
  });
});

test("next returns the highest number plus 1 for a recorded key and refuses an unrecorded one", async () => {
  await withFixture(async (fixture) => {
    const fresh = runCli(fixture, ["next", "NBR"]);
    assert.equal(fresh.stdout.trim(), "NBR-0001");
    const unrecorded = runCli(fixture, ["next", "PFE"]);
    assert.equal(unrecorded.status, 3, unrecorded.stdout + unrecorded.stderr);

    await addChange(fixture, { folder: "NBR-0001-first" });
    await addChange(fixture, { folder: "NBR-0003-third" });
    const gap = runCli(fixture, ["next", "NBR", "--json"]);
    assert.equal(gap.status, 0, gap.stdout + gap.stderr);
    assert.deepEqual(JSON.parse(gap.stdout), { key: "NBR", next: "NBR-0004" });
  });
});

test("next returns the change folder path for a repository and slug", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { repository: "nautilus-logbook", folder: "NLO-0001-first" });
    const before = await snapshotDirectory(fixture.root);

    const json = runCli(fixture, ["next", "NLO", "--repo", "nautilus-logbook", "--slug", "example", "--json"]);
    assert.equal(json.status, 0, json.stdout + json.stderr);
    assert.deepEqual(JSON.parse(json.stdout), {
      key: "NLO",
      next: "NLO-0002",
      volume: "private",
      path: "nautilus-logbook/NLO-0002-example",
    });

    const text = runCli(fixture, ["next", "NLO", "--slug", "example", "--repo", "nautilus-logbook"]);
    assert.equal(text.status, 0, text.stdout + text.stderr);
    assert.equal(text.stdout, "NLO-0002 private:nautilus-logbook/NLO-0002-example\n");

    const plain = runCli(fixture, ["next", "NLO", "--json"]);
    assert.equal(plain.status, 0, plain.stdout + plain.stderr);
    assert.deepEqual(JSON.parse(plain.stdout), { key: "NLO", next: "NLO-0002" });

    for (const [args, message] of [
      [["--repo", "Bad_Repo", "--slug", "example"], "invalid repository ID"],
      [["--repo", "nautilus-logbook", "--slug", "Bad Slug"], "invalid slug"],
      [["--repo", "nautilus-logbook", "--slug", "-example"], "invalid slug"],
      [["--repo", "nautilus-logbook"], "both --repo and --slug"],
      [["--slug", "example"], "both --repo and --slug"],
    ] as const) {
      const result = runCli(fixture, ["next", "NLO", ...args]);
      assert.equal(result.status, 1, `${args.join(" ")}: ${result.stdout}${result.stderr}`);
      assert.ok(result.stderr.includes(message), result.stderr);
    }

    const help = runCli(fixture, ["--help"]);
    assert.ok(help.stdout.includes("next <key> [--repo <id> --slug <slug>]"), help.stdout);
    assert.deepEqual(await snapshotDirectory(fixture.root), before);
  });
});

test("list filters by repository and status", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { folder: "NBR-0001-draft" });
    await addChange(fixture, {
      folder: "NBR-0002-approved",
      spec: "status: approved\napproved: 2026-03-01",
      plan: "status: approved\napproved: 2026-03-01",
    });
    await addRepository(fixture, "other-repo");
    await addChange(fixture, { repository: "other-repo", folder: "NCH-0001-other" });
    const result = runCli(fixture, ["list", "--repo", "demo-repo", "--status", "approved", "--json"]);
    const records = JSON.parse(result.stdout) as Array<Record<string, unknown> & { path: string }>;
    assert.equal(result.status, 0);
    assert.equal(records.length, 1);
    assert.equal(records[0].path, "demo-repo/NBR-0002-approved");
    assert.equal(records[0].volume, "private");
    assert.equal(records[0].id, "NBR-0002");
    assert.deepEqual(records[0].former_ids, []);
    assert.equal(records[0].key, "NBR");
    assert.equal(records[0].ticket, null);
    assert.equal(records[0].remote, null);
    assert.equal(records[0].branch, null);
    assert.equal(records[0].merge_request, null);
    assert.equal(records[0].merge_request_status, null);
    assert.equal(records[0].harness_type, null);
    assert.equal(records[0].harness_model, null);
    assert.equal(records[0].review_request, false);
    assert.deepEqual(records[0].prerequisites, []);
    assert.equal(records[0].queued, false);
    assert.equal(records[0].claimed_by, null);
    assert.equal(records[0].target_machine, null);
    assert.deepEqual(Object.keys(records[0]).sort(), [
      "branch",
      "claimed_by",
      "documents",
      "former_ids",
      "harness_model",
      "harness_type",
      "id",
      "key",
      "merge_request",
      "merge_request_status",
      "number",
      "path",
      "prerequisites",
      "queued",
      "remote",
      "repository",
      "review_request",
      "slug",
      "target_machine",
      "ticket",
      "volume",
    ]);

    const text = runCli(fixture, ["list", "--repo", "demo-repo", "--status", "approved"]);
    assert.ok(text.stdout.startsWith("private:demo-repo/NBR-0002-approved "), text.stdout);
  });
});

test("show finds a change by ID and returns each document status and path", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { repository: "other-repo", folder: "NCH-0007-example", tasks: "status: draft" });
    const result = runCli(fixture, ["show", "NCH-0007", "--json"]);
    const record = JSON.parse(result.stdout) as Record<string, unknown> & {
      documents: Record<string, { status: string; path: string }>;
    };
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(record.id, "NCH-0007");
    assert.deepEqual(record.former_ids, []);
    assert.equal(record.key, "NCH");
    assert.equal(record.ticket, null);
    assert.equal(record.remote, null);
    assert.equal(record.branch, null);
    assert.equal(record.merge_request, null);
    assert.equal(record.merge_request_status, null);
    assert.equal(record.harness_model, null);
    assert.equal(record.review_request, false);
    assert.deepEqual(record.prerequisites, []);
    assert.equal(record.queued, false);
    assert.equal(record.claimed_by, null);
    assert.equal(record.target_machine, null);
    assert.equal(record.repository, "other-repo");
    assert.equal(record.number, "0007");
    assert.equal(record.slug, "example");
    assert.equal(record.path, "other-repo/NCH-0007-example");
    assert.equal(record.volume, "private");
    assert.equal(record.remote_location, null);
    assert.deepEqual(Object.keys(record).sort(), [
      "branch",
      "claimed_by",
      "documents",
      "former_ids",
      "harness_model",
      "harness_type",
      "id",
      "key",
      "merge_request",
      "merge_request_status",
      "number",
      "path",
      "prerequisites",
      "queued",
      "remote",
      "remote_location",
      "repository",
      "review_request",
      "slug",
      "target_machine",
      "ticket",
      "volume",
    ]);
    assert.equal(record.documents.spec.status, "draft");
    assert.equal(record.documents.tasks.path, "other-repo/NCH-0007-example/tasks.md");

    const unknown = runCli(fixture, ["show", "NCH-0008"]);
    assert.notEqual(unknown.status, 0, unknown.stdout + unknown.stderr);
    assert.ok(unknown.stderr.includes("change not found"), unknown.stderr);

    await addChange(fixture, { repository: "third-repo", folder: "NCH-0007-duplicate" });
    const duplicate = runCli(fixture, ["show", "NCH-0007"]);
    assert.equal(duplicate.status, 3, duplicate.stdout + duplicate.stderr);
    assert.ok(duplicate.stderr.includes("more than one change folder"), duplicate.stderr);
  });
});

test("check reports change folders without a valid key and number", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { folder: "0001-x" });
    const errors = await checkErrors(fixture);
    assert.ok(
      errors.some(
        (error) => error.includes("demo-repo/0001-x") && error.includes("<KEY>-<NNNN>-<lowercase-kebab-case-slug>"),
      ),
    );
  });
});

test("check rejects change number 0000", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { folder: "NBR-0000-zero" });
    assert.ok((await checkErrors(fixture)).some((error) => error.includes("numbering starts at 0001")));
  });
});

test("check rejects lowercase repository keys in change folders", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { folder: "nbr-0001-x" });
    const errors = await checkErrors(fixture);
    assert.ok(
      errors.some(
        (error) => error.includes("demo-repo/nbr-0001-x") && error.includes("<KEY>-<NNNN>-<lowercase-kebab-case-slug>"),
      ),
    );
  });
});

test("check reports a change folder with a key outside its repository's key ranges", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { folder: "NBR-0001-first" });
    await addChange(fixture, { folder: "NBX-0002-second" });
    assert.ok(
      (await checkErrors(fixture)).some((error) =>
        error.includes("change folder demo-repo/NBX-0002-second is outside the key ranges of repository 'demo-repo'"),
      ),
    );
  });
});

test("check reports a key with overlapping key ranges in two repository folders", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { folder: "NBR-0001-first" });
    await addChange(fixture, { repository: "other-repo", folder: "NBR-0002-second" });
    assert.ok(
      (await checkErrors(fixture)).some((error) =>
        error.includes(
          "key 'NBR' has overlapping key ranges in more than one repository: private:demo-repo, private:other-repo",
        ),
      ),
    );
  });
});

test("check rejects an invalid ticket in spec frontmatter", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { spec: "status: draft\nticket: abc-1" });
    assert.ok((await checkErrors(fixture)).some((error) => error.includes("ticket must look like ABC-123")));
  });
});

test("check rejects ticket frontmatter outside spec.md", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { plan: "status: draft\nticket: ABC-1" });
    assert.ok(
      (await checkErrors(fixture)).some(
        (error) => error.includes("unknown frontmatter field 'ticket'") && error.includes("plan.md"),
      ),
    );
  });
});

test("check accepts a valid ticket and show returns it as JSON", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { spec: "status: draft\nticket: ABC-12345" });
    const check = runCli(fixture, ["check"]);
    assert.equal(check.status, 0, check.stdout + check.stderr);

    const show = runCli(fixture, ["show", "NBR-0001", "--json"]);
    assert.equal(show.status, 0, show.stdout + show.stderr);
    assert.equal(JSON.parse(show.stdout).ticket, "ABC-12345");
  });
});

const IMPLEMENTATION_FIELDS = [
  "remote: git@gitlab.example:billing/billing-api.git",
  "branch: feat/NBR-0013-merge-requests",
  "merge-request: https://gitlab.example/billing/billing-api/-/merge_requests/12",
  "merge-request-status: open",
  "harness-type: pi",
  "harness-model: anthropic/claude-sonnet-4.5",
  "review-request: yes",
];

function specWith(fields: Record<string, string>): string {
  const lines = ["status: draft"];
  for (const [key, value] of Object.entries(fields)) lines.push(`${key}: ${value}`);
  return lines.join("\n");
}

test("check accepts the implementation fields in spec.md", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { spec: ["status: draft", ...IMPLEMENTATION_FIELDS].join("\n") });
    const result = runCli(fixture, ["check", "--json"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { ok: true, errors: [], warnings: [] });
  });
});

test("check accepts a done specification with a merged merge request", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, {
      spec: [
        "status: done",
        "approved: 2026-03-01",
        ...IMPLEMENTATION_FIELDS.slice(0, 3),
        "merge-request-status: merged",
      ].join("\n"),
      plan: "status: approved\napproved: 2026-03-01",
      tasks: "status: approved\napproved: 2026-03-01",
    });
    const result = runCli(fixture, ["check", "--json"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { ok: true, errors: [], warnings: [] });
  });
});

test("check accepts https, ssh, and scp-like remotes", async () => {
  for (const remote of [
    "https://github.com/example/x.git",
    "ssh://git@gitlab.example:2222/group/x.git",
    "git@gitlab.example:group/x.git",
  ]) {
    await withFixture(async (fixture) => {
      await addChange(fixture, { spec: specWith({ remote, branch: "feat/x" }) });
      const result = runCli(fixture, ["check", "--json"]);
      assert.equal(result.status, 0, `${remote}: ${result.stdout}${result.stderr}`);
    });
  }
});

test("show and list return the implementation fields as JSON", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { spec: ["status: draft", ...IMPLEMENTATION_FIELDS].join("\n") });
    const expected = {
      volume: "private",
      remote: "git@gitlab.example:billing/billing-api.git",
      branch: "feat/NBR-0013-merge-requests",
      merge_request: "https://gitlab.example/billing/billing-api/-/merge_requests/12",
      merge_request_status: "open",
      harness_type: "pi",
      harness_model: "anthropic/claude-sonnet-4.5",
      review_request: true,
    };

    const show = runCli(fixture, ["show", "NBR-0001", "--json"]);
    assert.equal(show.status, 0, show.stdout + show.stderr);
    const record = JSON.parse(show.stdout) as Record<string, unknown>;
    for (const [key, value] of Object.entries(expected)) assert.equal(record[key], value, key);

    const list = runCli(fixture, ["list", "--json"]);
    assert.equal(list.status, 0, list.stdout + list.stderr);
    const records = JSON.parse(list.stdout) as Array<Record<string, unknown>>;
    for (const [key, value] of Object.entries(expected)) assert.equal(records[0][key], value, key);

    const text = runCli(fixture, ["show", "NBR-0001"]);
    assert.equal(
      text.stdout,
      "private:demo-repo/NBR-0001-first-change spec=draft:demo-repo/NBR-0001-first-change/spec.md " +
        "plan=draft:demo-repo/NBR-0001-first-change/plan.md " +
        "tasks=missing:demo-repo/NBR-0001-first-change/tasks.md " +
        "harness-type=pi harness-model=anthropic/claude-sonnet-4.5 review-request=yes\n",
    );
    assert.equal(
      runCli(fixture, ["list"]).stdout,
      "private:demo-repo/NBR-0001-first-change spec=draft plan=draft tasks=missing\n",
    );
  });
});

test("check accepts a branch without a remote", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { spec: specWith({ branch: "feat/x" }) });
    const result = runCli(fixture, ["check", "--json"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { ok: true, errors: [], warnings: [] });
  });
});

test("check rejects an empty branch", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { spec: "status: draft\nremote: git@gitlab.example:group/x.git\nbranch:" });
    assert.deepEqual(await checkErrors(fixture), [
      "volume 'private': demo-repo/NBR-0001-first-change/spec.md:4: invalid frontmatter field",
      "volume 'private': demo-repo/NBR-0001-first-change/spec.md: remote requires branch",
    ]);
  });
});

test("check rejects implementation fields outside spec.md", async () => {
  for (const document of ["plan", "tasks"] as const) {
    await withFixture(async (fixture) => {
      const approved = "status: approved\napproved: 2026-03-01";
      await addChange(fixture, {
        spec: approved,
        plan: document === "plan" ? `${approved}\nbranch: feat/x` : approved,
        tasks: document === "tasks" ? `${approved}\nbranch: feat/x` : approved,
      });
      assert.deepEqual(await checkErrors(fixture), [
        `volume 'private': demo-repo/NBR-0001-first-change/${document}.md: unknown frontmatter field 'branch'`,
      ]);
    });
  }
});

test("check reports each invalid implementation field", async () => {
  const remote = "git@gitlab.example:group/x.git";
  const branch = "feat/x";
  const mergeRequest = "https://gitlab.example/x/-/merge_requests/1";
  const remoteError =
    "remote must be an https://, ssh://, or user@host:path URL without credentials, query, or fragment";
  const cases: Array<[Record<string, string>, string]> = [
    [{ remote }, "remote requires branch"],
    [
      { branch, "merge-request": mergeRequest, "merge-request-status": "open" },
      "merge-request requires remote and branch",
    ],
    [{ "merge-request": mergeRequest, "merge-request-status": "open" }, "merge-request requires remote and branch"],
    [{ remote, branch, "merge-request": mergeRequest }, "merge-request requires merge-request-status"],
    [{ remote, branch, "merge-request-status": "open" }, "merge-request-status requires merge-request"],
    [
      { remote, branch, "merge-request": mergeRequest, "merge-request-status": "pending" },
      "merge-request-status must be one of closed, draft, merged, open",
    ],
    [{ remote: "https://user:token@github.com/example/x.git", branch }, remoteError],
    [{ remote: "example.com/x", branch }, remoteError],
    [{ remote: "https://gitlab.example/group/x.git?private_token=secret", branch }, remoteError],
    [{ remote: "https://gitlab.example/group/x.git#secret", branch }, remoteError],
    [{ remote: "ssh://git@gitlab.example/group/x.git?token=secret", branch }, remoteError],
    [
      { remote, branch, "merge-request": "http://gitlab.example/x/-/merge_requests/1", "merge-request-status": "open" },
      "merge-request must be an https:// URL without user information",
    ],
    [
      {
        remote,
        branch,
        "merge-request": "https://user@gitlab.example/x/-/merge_requests/1",
        "merge-request-status": "open",
      },
      "merge-request must be an https:// URL without user information",
    ],
    [
      { "harness-model": "a b" },
      "harness-model must be one token of 1–100 non-whitespace, non-control characters and must not be 'none': a b",
    ],
    [{ "review-request": "no" }, "review-request must be yes: no"],
    ...["a b", "a..b", "-a", "/a", "a/", "a.lock"].map((name): [Record<string, string>, string] => [
      { remote, branch: name },
      "branch must not contain spaces or '..', start with '-' or '/', or end with '/' or '.lock'",
    ]),
  ];
  for (const [fields, message] of cases) {
    await withFixture(async (fixture) => {
      await addChange(fixture, { spec: specWith(fields) });
      assert.deepEqual(
        await checkErrors(fixture),
        [`volume 'private': demo-repo/NBR-0001-first-change/spec.md: ${message}`],
        JSON.stringify(fields),
      );
    });
  }
});

test("JSON works before or after a command", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture);
    const before = runCli(fixture, ["--json", "list"]);
    const after = runCli(fixture, ["list", "--json"]);
    assert.deepEqual(JSON.parse(before.stdout), JSON.parse(after.stdout));
  });
});

/** Returns the Logbook's version from its `package.json`. */
async function readVersion(): Promise<string> {
  const manifest = JSON.parse(await readFile(join(PROJECT_ROOT, "package.json"), "utf8")) as { version: string };
  return manifest.version;
}

test("--version prints the module and the version from package.json", async () => {
  const version = await readVersion();
  await withFixture(async (fixture) => {
    const text = runCli(fixture, ["--version"]);
    assert.equal(text.status, 0, text.stdout + text.stderr);
    assert.equal(text.stdout, `logbook ${version}\n`);
    const json = runCli(fixture, ["--version", "--json"]);
    assert.equal(json.status, 0, json.stdout + json.stderr);
    assert.deepEqual(JSON.parse(json.stdout), { module: "logbook", version });
    assert.equal(JSON.parse(runCli(fixture, ["describe", "--json"]).stdout).version, version);

    const manifest = join(fixture.root, "package.json");
    await writeFile(
      manifest,
      (await readFile(manifest, "utf8")).replace(/"version": "[^"]+"/, '"version": "0.0.1-test"'),
    );
    assert.equal(runCli(fixture, ["--version"]).stdout, "logbook 0.0.1-test\n");
    assert.equal(JSON.parse(runCli(fixture, ["describe", "--json"]).stdout).version, "0.0.1-test");
  });
});

test("package.json gives the Logbook a major.minor.patch version", async () => {
  assert.match(await readVersion(), /^\d+\.\d+\.\d+$/);
});

/** Runs the `logbook` command through a symbolic link, from a folder outside the Logbook. */
async function runLinked(fixture: Fixture, args: string[]) {
  const binFolder = join(fixture.outside, "local-bin");
  const link = join(binFolder, "logbook");
  await mkdir(binFolder, { recursive: true });
  await rm(link, { force: true });
  await chmod(join(fixture.root, "bin", "logbook.js"), 0o755);
  await symlink(join(fixture.root, "bin", "logbook.js"), link);
  const cwd = join(fixture.outside, "elsewhere");
  await mkdir(cwd, { recursive: true });
  return spawnSync(link, args, { cwd, env: { ...process.env, ...registryEnv(fixture.root) }, encoding: "utf8" });
}

test("the logbook command runs through a symbolic link from another folder like the script", async () => {
  await withFixture(async (fixture) => {
    await addChange(fixture, { tasks: "status: draft" });
    const linked = await runLinked(fixture, ["list", "--json"]);
    const script = runCli(fixture, ["list", "--json"]);
    assert.equal(linked.status, 0, linked.stdout + linked.stderr);
    assert.equal(linked.stderr, "");
    assert.equal(linked.stdout, script.stdout);
    // main runs exactly once: one JSON document, one line.
    assert.equal(linked.stdout.split("\n").filter(Boolean).length, 1);
    assert.equal(JSON.parse(linked.stdout).length, 1);

    const failed = await runLinked(fixture, ["show", "NBR-0009", "--json"]);
    assert.equal(failed.status, 2, failed.stdout + failed.stderr);
    assert.equal(JSON.parse(failed.stdout).error.code, "change-not-found");
  });
});

test("the logbook command fails with unsupported-runtime below engines before it loads the Logbook", async () => {
  await withFixture(async (fixture) => {
    const manifest = join(fixture.root, "package.json");
    await writeFile(manifest, (await readFile(manifest, "utf8")).replace('"node": ">=26"', '"node": ">=999.1"'));
    // If the command loaded the Logbook, this would fail differently.
    await writeFile(fixture.script, 'throw new Error("the Logbook was loaded");\n');
    const running = process.versions.node;

    const json = await runLinked(fixture, ["list", "--json"]);
    assert.equal(json.status, 4, json.stdout + json.stderr);
    assert.equal(json.stderr, "");
    assert.deepEqual(JSON.parse(json.stdout), {
      error: {
        code: "unsupported-runtime",
        message: `logbook needs Node 999.1.0 or later, but this is Node ${running}`,
        details: { required: "999.1.0", running },
      },
    });

    const text = await runLinked(fixture, ["list"]);
    assert.equal(text.status, 4, text.stdout + text.stderr);
    assert.equal(text.stdout, "");
    assert.equal(text.stderr, `ERROR: logbook needs Node 999.1.0 or later, but this is Node ${running}\n`);
  });
});

test("the logbook command reports a failure outside the Logbook as external", async () => {
  await withFixture(async (fixture) => {
    const manifest = join(fixture.root, "package.json");
    await writeFile(manifest, (await readFile(manifest, "utf8")).replace('"node": ">=26"', '"node": "^26"'));
    const json = await runLinked(fixture, ["list", "--json"]);
    assert.equal(json.status, 4, json.stdout + json.stderr);
    assert.deepEqual(JSON.parse(json.stdout), {
      error: { code: "external", message: "engines.node must have the form >=X.Y.Z, not '^26'", details: {} },
    });
  });
});
