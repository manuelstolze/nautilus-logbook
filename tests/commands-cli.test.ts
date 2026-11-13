import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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


function today(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const SPEC_BODY = "# Specification: Example\n\n## Problem and outcome\n\nNew text.\n";
const TASKS_BODY = "# Tasks: Example\n\n- [ ] **T01** — Do it.\n";

/** Creates NLO-0001 and approves it up to the task list. */
function approvedChange(book: Logbook, withTasks = true): void {
  ok(logbook(book, NEW));
  ok(logbook(book, ["approve", "NLO-0001", "spec", "plan"]));
  if (withTasks) {
    ok(logbook(book, ["write", "NLO-0001", "tasks"], { input: TASKS_BODY }));
    ok(logbook(book, ["approve", "NLO-0001", "tasks"]));
  }
}

function fails(result: Run, message: string | RegExp): void {
  assert.equal(result.status, 1, result.stdout + result.stderr);
  if (typeof message === "string") assert.equal(result.stderr, `ERROR: ${message}\n`);
  else assert.match(result.stderr, message);
}

describe("write", () => {
  test("replaces the body, keeps the frontmatter, and makes no commit for identical text", async () => {
    await withLogbook(async (book) => {
      ok(logbook(book, NEW));
      const result = ok(logbook(book, ["write", "NLO-0001", "spec"], { input: SPEC_BODY }));
      assert.match(result.stdout, /^NLO-0001 spec=draft plan=draft commit [0-9a-f]{7}\n$/);
      assert.equal(await read(book, "spec"), `---\nstatus: draft\n---\n\n${SPEC_BODY}`);
      assert.equal(subjects(book.changes)[0], "📝 docs(logbook): draft NLO-0001 spec");

      const again = ok(logbook(book, ["write", "NLO-0001", "spec", "--json"], { input: SPEC_BODY }));
      assert.deepEqual(JSON.parse(again.stdout), {
        id: "NLO-0001",
        documents: [],
        statuses: { spec: "draft", plan: "draft" },
        commit: null,
      });
      assert.equal(subjects(book.changes).length, 3);
    });
  });

  test("creates the task list only after approval and resets approvals on a change", async () => {
    await withLogbook(async (book) => {
      ok(logbook(book, NEW));
      fails(logbook(book, ["write", "NLO-0001", "tasks"], { input: TASKS_BODY }), "a task list needs an approved spec and plan in NLO-0001");
      approvedChange(book);
      const result = ok(logbook(book, ["write", "NLO-0001", "plan", "--json"], { input: "# Plan: Example\n\nChanged.\n" }));
      const json = JSON.parse(result.stdout);
      assert.deepEqual(json.documents, ["spec", "plan", "tasks"]);
      assert.deepEqual(json.statuses, { spec: "draft", plan: "draft", tasks: "draft" });
      assert.match(await read(book, "spec"), /^---\nstatus: draft\n---\n/);
      assert.equal(subjects(book.changes)[0], "📝 docs(logbook): draft NLO-0001 plan");
    });
  });

  test("keeps every status and date with --fix", async () => {
    await withLogbook(async (book) => {
      approvedChange(book);
      const before = await read(book, "plan");
      ok(logbook(book, ["write", "NLO-0001", "plan", "--fix", "typo"], { input: "# Plan: Example\n\nFixed.\n" }));
      assert.equal(await read(book, "plan"), `---\nstatus: approved\napproved: ${today()}\n---\n\n# Plan: Example\n\nFixed.\n`);
      assert.notEqual(await read(book, "plan"), before);
      assert.match(await read(book, "spec"), new RegExp(`^---\\nstatus: approved\\napproved: ${today()}\\n---`));
      assert.equal(subjects(book.changes)[0], "✏️ fix(logbook): typo in NLO-0001 plan");
    });
  });
});

describe("approve, done, abandon, and record", () => {
  test("approve sets today's date and commits with its message", async () => {
    await withLogbook(async (book) => {
      ok(logbook(book, NEW));
      for (const kinds of [["spec"], ["tasks"], ["spec", "plan", "tasks"], ["plan", "nothing"]]) {
        assert.equal(logbook(book, ["approve", "NLO-0001", ...kinds]).status, 1, kinds.join(" "));
      }
      const result = JSON.parse(ok(logbook(book, ["approve", "NLO-0001", "plan", "spec", "--json"])).stdout);
      assert.deepEqual(result.statuses, { spec: "approved", plan: "approved" });
      assert.match(await read(book, "spec"), new RegExp(`^---\\nstatus: approved\\napproved: ${today()}\\n---`));
      assert.equal(subjects(book.changes)[0], "📝 docs(logbook): approve NLO-0001 spec and plan");
      ok(logbook(book, ["write", "NLO-0001", "tasks"], { input: TASKS_BODY }));
      ok(logbook(book, ["approve", "NLO-0001", "tasks"]));
      assert.equal(await read(book, "tasks"), `---\nstatus: approved\napproved: ${today()}\n---\n\n${TASKS_BODY}`);
      assert.equal(subjects(book.changes)[0], "📝 docs(logbook): approve NLO-0001 tasks");
      fails(logbook(book, ["approve", "NLO-0001", "tasks"]), "cannot approve NLO-0001 tasks: its status is approved, not draft");
    });
  });

  test("done and abandon set the status and commit with their messages", async () => {
    await withLogbook(async (book) => {
      ok(logbook(book, NEW));
      fails(logbook(book, ["done", "NLO-0001"]), "cannot mark NLO-0001 done: spec, plan, tasks must be approved");
      fails(logbook(book, ["abandon", "NLO-0001"]), "--reason must be one non-empty line");
      approvedChange(book);
      assert.match(ok(logbook(book, ["done", "NLO-0001"])).stdout, /^NLO-0001 spec=done plan=approved tasks=approved commit /);
      assert.match(await read(book, "spec"), new RegExp(`^---\\nstatus: done\\napproved: ${today()}\\n---`));
      assert.equal(subjects(book.changes)[0], "✅ chore(logbook): mark NLO-0001 done");
      ok(logbook(book, ["abandon", "NLO-0001", "--reason", "No longer needed"]));
      assert.match(await read(book, "spec"), /^---\nstatus: abandoned\nreason: No longer needed\n---/);
      assert.equal(subjects(book.changes)[0], "🚫 chore(logbook): abandon NLO-0001");
    });
  });

  test("record keeps the status and approval and names the branch or the merge request", async () => {
    await withLogbook(async (book) => {
      approvedChange(book, false);
      const branch = ["record", "NLO-0001", "--remote", "https://github.com/example/x.git", "--branch", "feat/x"];
      ok(logbook(book, branch));
      assert.match(await read(book, "spec"), /^---\nstatus: approved\napproved: .*\nremote: https:\/\/github\.com\/example\/x\.git\nbranch: feat\/x\n---/);
      assert.equal(subjects(book.changes)[0], "🔗 chore(logbook): record NLO-0001 branch");
      const count = subjects(book.changes).length;
      ok(logbook(book, branch));
      assert.equal(subjects(book.changes).length, count);
      ok(logbook(book, [...branch, "--merge-request", "https://github.com/example/x/pull/1", "--merge-request-status", "open"]));
      assert.match(await read(book, "spec"), /merge-request: https:\/\/github\.com\/example\/x\/pull\/1\nmerge-request-status: open\n---/);
      assert.equal(subjects(book.changes)[0], "🔗 chore(logbook): record NLO-0001 merge request");
    });
  });

  test("record with credentials in the remote leaves spec.md unchanged and makes no commit", async () => {
    await withLogbook(async (book) => {
      approvedChange(book, false);
      const before = await readFile(join(book.changes, FOLDER, "spec.md"));
      const head = git(book.changes, "rev-parse", "HEAD");
      const result = logbook(book, ["record", "NLO-0001", "--remote", "https://user:token@github.com/example/x.git", "--branch", "feat/x"]);
      fails(result, /^ERROR: logbook check fails after the write; nothing was changed:\nchanges\/.*spec\.md: remote must be/);
      assert.deepEqual(await readFile(join(book.changes, FOLDER, "spec.md")), before);
      assert.equal(git(book.changes, "rev-parse", "HEAD"), head);
      assert.equal(git(book.changes, "status", "--porcelain"), "");
    });
  });
});

describe("write commands", () => {
  const COMMANDS: Array<{ args: string[]; input?: string }> = [
    { args: ["write", "NLO-0001", "spec"], input: SPEC_BODY },
    { args: ["approve", "NLO-0001", "spec", "plan"] },
    { args: ["done", "NLO-0001"] },
    { args: ["abandon", "NLO-0001", "--reason", "Dropped"] },
    { args: ["record", "NLO-0001", "--remote", "https://github.com/example/x.git", "--branch", "feat/x"] },
  ];

  test("refuse a document with uncommitted edits and write nothing", async () => {
    await withLogbook(async (book) => {
      ok(logbook(book, NEW));
      const path = join(book.changes, FOLDER, "spec.md");
      const edited = (await readFile(path, "utf8")) + "\nLocal edit.\n";
      await writeFile(path, edited);
      for (const { args, input } of COMMANDS.filter((command) => command.args[0] !== "done")) {
        fails(logbook(book, args, { input }), `uncommitted edits in changes/${FOLDER}/spec.md; commit or discard them first`);
        assert.equal(await readFile(path, "utf8"), edited);
      }
      assert.equal(subjects(book.changes).length, 2);
    });
  });

  test("done refuses a specification with uncommitted edits", async () => {
    await withLogbook(async (book) => {
      approvedChange(book);
      const path = join(book.changes, FOLDER, "spec.md");
      await writeFile(path, (await readFile(path, "utf8")) + "\nLocal edit.\n");
      fails(logbook(book, ["done", "NLO-0001"]), `uncommitted edits in changes/${FOLDER}/spec.md; commit or discard them first`);
    });
  });

  test("stop with the setup hint without changes/ as a Git repository", async () => {
    await withLogbook(async (book) => {
      await mkdir(join(book.changes, ".git"), { recursive: true });
      const hint = "changes/ is not a Git repository. Set it up with: git init changes, or git clone <url> changes";
      for (const { args, input } of [{ args: NEW }, ...COMMANDS]) fails(logbook(book, args, { input }), hint);
      await rm(book.changes, { recursive: true });
      fails(logbook(book, NEW), hint);
    }, "none");
  });
});
