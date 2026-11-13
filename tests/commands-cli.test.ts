import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";
import { git, subjects } from "./helpers/git.ts";

// The write commands end to end: the CLI runs as a process in a temporary
// Logbook whose changes/ is a real Git repository.

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TSX_CLI = fileURLToPath(import.meta.resolve("tsx/cli"));

type Logbook = { root: string; changes: string };
type Run = { status: number | null; stdout: string; stderr: string };

/** Copies the tool into `root`. `changes` is `init` for a new repository, `none` for no changes/, or a remote to clone. */
async function makeLogbook(root: string, changes: string = "init"): Promise<Logbook> {
  for (const folder of ["scripts", "src", "templates"]) await cp(join(PROJECT_ROOT, folder), join(root, folder), { recursive: true });
  await cp(join(PROJECT_ROOT, "package.json"), join(root, "package.json"));
  const path = join(root, "changes");
  if (changes === "init") {
    await mkdir(path);
    git(path, "init", "--quiet", "--initial-branch=main");
    git(path, "commit", "--quiet", "--allow-empty", "-m", "start");
  } else if (changes !== "none") {
    git(root, "clone", "--quiet", "--branch", "main", changes, path);
  }
  return { root, changes: path };
}

async function withLogbook(run: (logbook: Logbook, outside: string) => Promise<void>, changes = "init"): Promise<void> {
  const outside = await mkdtemp(join(tmpdir(), "logbook-cli-"));
  try {
    await run(await makeLogbook(join(outside, "logbook"), changes), outside);
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
}

function logbook(book: Logbook, args: string[], options: { input?: string; env?: NodeJS.ProcessEnv } = {}): Run {
  const env = { ...process.env, ...options.env };
  if (!options.env || !("NAUTILUS_LOGBOOK_SYNC_INTERVAL" in options.env)) delete env.NAUTILUS_LOGBOOK_SYNC_INTERVAL;
  const result = spawnSync(process.execPath, [TSX_CLI, join(book.root, "scripts", "logbook.ts"), ...args], {
    cwd: dirname(book.root),
    env,
    input: options.input ?? "",
    encoding: "utf8",
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function ok(result: Run): Run {
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return result;
}

const FOLDER = "nautilus-logbook/NLO-0001-example";
const NEW = ["new", "NLO", "--repo", "nautilus-logbook", "--slug", "example", "--title", "Example"];

function read(book: Logbook, document: string): Promise<string> {
  return readFile(join(book.changes, FOLDER, `${document}.md`), "utf8");
}

describe("new", () => {
  test("creates both documents as drafts with the title and commits them", async () => {
    await withLogbook(async (book) => {
      const result = ok(logbook(book, NEW));
      assert.match(result.stdout, /^NLO-0001 spec=draft plan=draft commit [0-9a-f]{7}\n$/);
      assert.equal(result.stderr, "");
      const spec = await read(book, "spec");
      assert.match(spec, /^---\nstatus: draft\n---\n\n# Specification: Example\n/);
      assert.match(await read(book, "plan"), /^---\nstatus: draft\n---\n\n# Plan: Example\n/);
      await assert.rejects(read(book, "tasks"), { code: "ENOENT" });
      assert.deepEqual(subjects(book.changes), ["📝 docs(logbook): draft NLO-0001 spec and plan", "start"]);
      assert.equal(git(book.changes, "show", "--name-only", "--format=", "HEAD"), `${FOLDER}/plan.md\n${FOLDER}/spec.md`);
      assert.equal(git(book.changes, "status", "--porcelain"), "");

      const second = JSON.parse(ok(logbook(book, [...NEW.slice(0, 5), "second", "--title", "Second", "--json"])).stdout);
      assert.deepEqual(second, {
        id: "NLO-0002",
        documents: ["spec", "plan"],
        statuses: { spec: "draft", plan: "draft" },
        commit: git(book.changes, "rev-parse", "HEAD"),
      });
    });
  });

  test("rejects an invalid key, repository ID, slug, and title, and creates nothing", async () => {
    await withLogbook(async (book) => {
      const cases: Array<[string[], string]> = [
        [["new", "nlo", "--repo", "nautilus-logbook", "--slug", "x", "--title", "X"], "invalid repository key: nlo"],
        [["new", "NLO", "--repo", "Bad_Repo", "--slug", "x", "--title", "X"], "invalid repository ID: Bad_Repo"],
        [["new", "NLO", "--repo", "nautilus-logbook", "--slug", "Bad", "--title", "X"], "invalid slug: Bad"],
        [["new", "NLO", "--repo", "nautilus-logbook", "--slug", "x"], "title must be one non-empty line"],
        [["new", "NLO", "--repo", "nautilus-logbook", "--slug", "x", "--title", " "], "title must be one non-empty line"],
      ];
      for (const [args, message] of cases) {
        const result = logbook(book, args);
        assert.equal(result.status, 1, result.stdout + result.stderr);
        assert.match(result.stderr, new RegExp(`^ERROR: ${message.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
      }
      assert.deepEqual(subjects(book.changes), ["start"]);
      assert.equal(git(book.changes, "status", "--porcelain", "--untracked-files=all"), "");
    });
  });
});

describe("show --document", () => {
  test("prints the text, or the frontmatter and body as JSON", async () => {
    await withLogbook(async (book) => {
      ok(logbook(book, NEW));
      const spec = await read(book, "spec");
      assert.equal(ok(logbook(book, ["show", "NLO-0001", "--document", "spec"])).stdout, spec);
      const json = JSON.parse(ok(logbook(book, ["show", "NLO-0001", "--document", "plan", "--json"])).stdout);
      assert.deepEqual(Object.keys(json), ["id", "document", "frontmatter", "body"]);
      assert.equal(json.id, "NLO-0001");
      assert.equal(json.document, "plan");
      assert.deepEqual(json.frontmatter, { status: "draft" });
      assert.match(json.body, /^# Plan: Example\n/);
    });
  });

  test("reports a missing document with exit code 1", async () => {
    await withLogbook(async (book) => {
      ok(logbook(book, NEW));
      const result = logbook(book, ["show", "NLO-0001", "--document", "tasks"]);
      assert.equal(result.status, 1);
      assert.equal(result.stderr, "ERROR: NLO-0001 has no tasks\n");
    });
  });

  test("leaves show without --document unchanged", async () => {
    await withLogbook(async (book) => {
      ok(logbook(book, NEW));
      assert.equal(
        ok(logbook(book, ["show", "NLO-0001"])).stdout,
        `nautilus-logbook/NLO-0001-example spec=draft:changes/${FOLDER}/spec.md plan=draft:changes/${FOLDER}/plan.md tasks=missing:changes/${FOLDER}/tasks.md\n`,
      );
      const record = JSON.parse(ok(logbook(book, ["show", "NLO-0001", "--json"])).stdout);
      assert.equal(record.path, `changes/${FOLDER}`);
      assert.equal(record.documents.spec.path, `changes/${FOLDER}/spec.md`);
    });
  });
});

