import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";
import { git, subjects } from "./helpers/git.ts";

// Key changes end to end: former change IDs, `key change`, reuse, the
// prerequisite rewrite, and `check`. The CLI runs as a process in a temporary
// Logbook whose volumes are real Git repositories.

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

type Logbook = { root: string; volumes: Record<string, string> };
type Run = { status: number | null; stdout: string; stderr: string };

/** A Logbook with these volumes, each an empty Git repository with one commit. */
async function makeLogbook(root: string, names: string[]): Promise<Logbook> {
  for (const folder of ["scripts", "src", "templates"]) await cp(join(PROJECT_ROOT, folder), join(root, folder), { recursive: true });
  await cp(join(PROJECT_ROOT, "package.json"), join(root, "package.json"));
  const volumes: Record<string, string> = {};
  for (const name of names) {
    const path = join(root, "local", "volumes", name);
    await mkdir(path, { recursive: true });
    git(path, "init", "--quiet", "--initial-branch=main");
    git(path, "commit", "--quiet", "--allow-empty", "-m", "start");
    volumes[name] = path;
  }
  const lines = Object.entries(volumes).map(([name, path]) => `${name} = ${JSON.stringify(path)}`);
  await writeFile(join(root, "local", "volumes.toml"), `[volumes]\n${lines.join("\n")}\n`);
  return { root, volumes };
}

async function withLogbook(run: (book: Logbook) => Promise<void>, names = ["private"]): Promise<void> {
  const outside = await mkdtemp(join(tmpdir(), "logbook-key-change-"));
  try {
    await run(await makeLogbook(join(outside, "logbook"), names));
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
}

function logbook(book: Logbook, args: string[], input = ""): Run {
  const env = { ...process.env };
  delete env.NAUTILUS_LOGBOOK_SYNC_INTERVAL;
  const result = spawnSync(process.execPath, [join(book.root, "scripts", "logbook.ts"), ...args], {
    cwd: dirname(book.root),
    env,
    input,
    encoding: "utf8",
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function ok(result: Run): Run {
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return result;
}

function json(book: Logbook, args: string[]): any {
  return JSON.parse(ok(logbook(book, [...args, "--json"])).stdout);
}

/** Writes a key record of `key`, with these ranges, into a repository folder of a volume. */
async function keyRecord(volume: string, repository: string, key: string, ranges: Array<[string, number, number?]>): Promise<void> {
  const text = ranges.map(([rangeKey, first, last]) => `[[ranges]]\nkey = "${rangeKey}"\nfirst = ${first}\n${last === undefined ? "" : `last = ${last}\n`}`);
  await mkdir(join(volume, repository), { recursive: true });
  await writeFile(join(volume, repository, "repository.toml"), `key = "${key}"\n\n${text.join("\n")}`);
}

/** Writes a change folder with these frontmatters, in the order spec, plan, tasks. */
async function seed(volume: string, repository: string, folder: string, documents: { spec?: string; plan?: string; tasks?: string } = {}): Promise<void> {
  const all = { spec: "status: draft", plan: "status: draft", ...documents };
  for (const [kind, frontmatter] of Object.entries(all)) {
    if (frontmatter === undefined) continue;
    const path = join(volume, repository, folder, `${kind}.md`);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `---\n${frontmatter}\n---\n\n# ${kind}\n`);
  }
}

function commitAll(volume: string, message = "seed"): void {
  git(volume, "add", ".");
  git(volume, "commit", "--quiet", "-m", message);
}

function read(volume: string, path: string): Promise<string> {
  return readFile(join(volume, path), "utf8");
}

const APPROVED = { spec: "status: approved\napproved: 2026-11-01", plan: "status: approved\napproved: 2026-11-01", tasks: "status: approved\napproved: 2026-11-02" };

/** Repository `demo` in `private` with ABC-0001 and ABC-0002, already renamed to XYZ in its key record. */
async function renamedDemo(book: Logbook): Promise<string> {
  const volume = book.volumes.private;
  await keyRecord(volume, "demo", "XYZ", [["ABC", 1, 2], ["XYZ", 1]]);
  await seed(volume, "demo", "ABC-0001-one");
  await seed(volume, "demo", "ABC-0002-two");
  commitAll(volume);
  return volume;
}

describe("former change IDs", () => {
  test("show and list give the current ID, the former IDs, and the frozen path", async () => {
    await withLogbook(async (book) => {
      await renamedDemo(book);
      const record = json(book, ["show", "ABC-0001"]);
      assert.equal(record.id, "XYZ-0001");
      assert.equal(record.key, "XYZ");
      assert.deepEqual(record.former_ids, ["ABC-0001"]);
      assert.equal(record.number, "0001");
      assert.equal(record.slug, "one");
      assert.equal(record.path, "demo/ABC-0001-one");
      assert.deepEqual(json(book, ["show", "XYZ-0001"]), record);
      const listed = json(book, ["list"]);
      assert.deepEqual(listed.map((entry: any) => [entry.id, entry.former_ids, entry.path]), [
        ["XYZ-0001", ["ABC-0001"], "demo/ABC-0001-one"],
        ["XYZ-0002", ["ABC-0002"], "demo/ABC-0002-two"],
      ]);
      assert.equal(ok(logbook(book, ["list"])).stdout.split("\n")[0], "private:demo/ABC-0001-one id=XYZ-0001 former-ids=ABC-0001 spec=draft plan=draft tasks=missing");
      ok(logbook(book, ["check"]));
    });
  });

  test("approve, write, record, queue, and prerequisites given a former ID change the same change", async () => {
    await withLogbook(async (book) => {
      const volume = await renamedDemo(book);
      assert.match(ok(logbook(book, ["approve", "ABC-0002", "spec", "plan"])).stdout, /^XYZ-0002 volume=private spec=approved plan=approved commit /);
      assert.equal(subjects(volume)[0], "📝 docs(logbook): approve XYZ-0002 spec and plan");
      ok(logbook(book, ["write", "ABC-0002", "tasks"], "# Tasks\n\n- [ ] **T1** — Do it.\n"));
      ok(logbook(book, ["approve", "ABC-0002", "tasks"]));
      ok(logbook(book, ["record", "ABC-0002", "--branch", "feat/XYZ-0002-two"]));
      ok(logbook(book, ["queue", "ABC-0002"]));
      const spec = await read(volume, "demo/ABC-0002-two/spec.md");
      assert.match(spec, /^---\nstatus: approved\napproved: \d{4}-\d{2}-\d{2}\nbranch: feat\/XYZ-0002-two\nqueued: yes\n---/);
      ok(logbook(book, ["unqueue", "ABC-0002"]));

      ok(logbook(book, ["prerequisites", "ABC-0002", "ABC-0001"]));
      assert.match(await read(volume, "demo/ABC-0002-two/spec.md"), /\nprerequisites: ABC-0001\n/);
      assert.deepEqual(json(book, ["show", "XYZ-0002"]).prerequisites, [{ id: "ABC-0001", status: "draft" }]);
      assert.equal(subjects(volume)[0], "📝 docs(logbook): set XYZ-0002 prerequisites");
      ok(logbook(book, ["check"]));
    });
  });

  test("an ID outside every range is not found", async () => {
    await withLogbook(async (book) => {
      await renamedDemo(book);
      const result = logbook(book, ["show", "ABC-0003", "--json"]);
      assert.equal(result.status, 2);
      assert.equal(JSON.parse(result.stdout).error.code, "change-not-found");
    });
  });
});
