import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, cp, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";
import { COMMANDS, type CommandSpec, type JsonSchema } from "../src/adapters/cli.ts";
import { CommandError } from "../src/domain/errors.ts";
import { bareRemote, git, keyRecordText, subjects } from "./helpers/git.ts";
import { registryEnv, registryPath } from "./helpers/registry.ts";

// The write commands end to end: the CLI runs as a process in a temporary
// Logbook whose changes/ is a real Git repository.

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

type Logbook = { root: string; changes: string };
type Run = { status: number | null; stdout: string; stderr: string };

/** The key records of the repositories that the tests create changes in. */
const KEYS = { "nautilus-bridge": "NBR", "nautilus-logbook": "NLO" };

/**
 * Copies the tool into `root`. `changes` is `init` for a new repository with
 * the key records of KEYS, `fresh` for one without, `none` for no changes/,
 * or a remote to clone.
 */
async function makeLogbook(root: string, changes: string = "init"): Promise<Logbook> {
  for (const folder of ["scripts", "src", "templates"])
    await cp(join(PROJECT_ROOT, folder), join(root, folder), { recursive: true });
  await cp(join(PROJECT_ROOT, "package.json"), join(root, "package.json"));
  const path = join(root, "local", "volumes", "private");
  if (changes !== "none") await mkdir(dirname(path), { recursive: true });
  if (changes === "init" || changes === "fresh") {
    await mkdir(path);
    git(path, "init", "--quiet", "--initial-branch=main");
    if (changes === "init") {
      for (const [repository, key] of Object.entries(KEYS)) {
        await mkdir(join(path, repository));
        await writeFile(join(path, repository, "repository.toml"), keyRecordText(key));
      }
      git(path, "add", ".");
    }
    git(path, "commit", "--quiet", "--allow-empty", "-m", "start");
  } else if (changes !== "none") {
    git(root, "clone", "--quiet", "--branch", "main", changes, path);
  }
  if (changes !== "none") {
    await mkdir(dirname(registryPath(root)), { recursive: true });
    await writeFile(registryPath(root), `[volumes]\nprivate = ${JSON.stringify(path)}\n`);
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

function logbook(
  book: Logbook,
  args: string[],
  options: { input?: string | undefined; env?: NodeJS.ProcessEnv } = {},
): Run {
  const env = { ...process.env, ...registryEnv(book.root), ...options.env };
  if (!options.env || !("NAUTILUS_LOGBOOK_SYNC_INTERVAL" in options.env)) delete env.NAUTILUS_LOGBOOK_SYNC_INTERVAL;
  const result = spawnSync(process.execPath, [join(book.root, "scripts", "logbook.ts"), ...args], {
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
      assert.match(result.stdout, /^NLO-0001 volume=private spec=draft plan=draft commit [0-9a-f]{7}\n$/);
      assert.equal(result.stderr, "");
      const spec = await read(book, "spec");
      assert.match(spec, /^---\nstatus: draft\n---\n\n# Specification: Example\n/);
      assert.match(await read(book, "plan"), /^---\nstatus: draft\n---\n\n# Plan: Example\n/);
      await assert.rejects(read(book, "tasks"), { code: "ENOENT" });
      assert.deepEqual(subjects(book.changes), ["📝 docs(logbook): draft NLO-0001 spec and plan", "start"]);
      assert.equal(
        git(book.changes, "show", "--name-only", "--format=", "HEAD"),
        `${FOLDER}/plan.md\n${FOLDER}/spec.md`,
      );
      assert.equal(git(book.changes, "status", "--porcelain"), "");

      const second = JSON.parse(
        ok(logbook(book, [...NEW.slice(0, 5), "second", "--title", "Second", "--json"])).stdout,
      );
      assert.deepEqual(second, {
        id: "NLO-0002",
        volume: "private",
        documents: ["spec", "plan"],
        statuses: { spec: "draft", plan: "draft" },
        commit: git(book.changes, "rev-parse", "HEAD"),
        warnings: [],
      });
    });
  });

  test("creates a ticketed specification and returns the ticket in JSON", async () => {
    await withLogbook(async (book) => {
      const result = ok(logbook(book, [...NEW, "--ticket", "NLO-13"]));
      assert.match(result.stdout, /^NLO-0001 volume=private spec=draft plan=draft commit [0-9a-f]{7}\n$/);
      assert.match(await read(book, "spec"), /^---\nstatus: draft\nticket: NLO-13\n---\n\n# Specification: Example\n/);
      assert.match(await read(book, "plan"), /^---\nstatus: draft\n---\n/);
      assert.deepEqual(subjects(book.changes), ["📝 docs(logbook): draft NLO-0001 spec and plan", "start"]);

      const listed = JSON.parse(ok(logbook(book, ["list", "--json"])).stdout);
      assert.equal(listed[0].ticket, "NLO-13");
      const shown = JSON.parse(ok(logbook(book, ["show", "NLO-0001", "--json"])).stdout);
      assert.equal(shown.ticket, "NLO-13");
    });
  });

  test("rejects an invalid key, repository ID, slug, title, and ticket, and creates nothing", async () => {
    await withLogbook(async (book) => {
      const cases: Array<[string[], string]> = [
        [["new", "nlo", "--repo", "nautilus-logbook", "--slug", "x", "--title", "X"], "invalid repository key: nlo"],
        [["new", "NB", "--repo", "nautilus-logbook", "--slug", "x", "--title", "X"], "invalid repository key: NB"],
        [["new", "NLO", "--repo", "Bad_Repo", "--slug", "x", "--title", "X"], "invalid repository ID: Bad_Repo"],
        [["new", "NLO", "--repo", "nautilus-logbook", "--slug", "Bad", "--title", "X"], "invalid slug: Bad"],
        [["new", "NLO", "--repo", "nautilus-logbook", "--slug", "x"], "title must be one non-empty line"],
        [
          ["new", "NLO", "--repo", "nautilus-logbook", "--slug", "x", "--title", " "],
          "title must be one non-empty line",
        ],
        [
          ["new", "NLO", "--repo", "nautilus-logbook", "--slug", "x", "--title", "X", "--ticket", "nlo-13"],
          "ticket must look like ABC-123",
        ],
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

/** A Logbook whose volume has no key records yet. */
function withFreshLogbook(run: (logbook: Logbook, outside: string) => Promise<void>): Promise<void> {
  return withLogbook(run, "fresh");
}

/** Writes a change folder with draft documents directly into the volume and commits it. */
async function seedChange(book: Logbook, repository: string, folder: string): Promise<void> {
  for (const kind of ["spec", "plan"]) {
    const path = join(book.changes, repository, folder, `${kind}.md`);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `---\nstatus: draft\n---\n\n# ${kind}\n`);
  }
  git(book.changes, "add", ".");
  git(book.changes, "commit", "--quiet", "-m", `seed ${folder}`);
}

/** Registers a second, empty volume named `work` next to `private`. */
async function addWorkVolume(book: Logbook): Promise<string> {
  const path = join(book.root, "local", "volumes", "work");
  await mkdir(path, { recursive: true });
  git(path, "init", "--quiet", "--initial-branch=main");
  git(path, "commit", "--quiet", "--allow-empty", "-m", "start");
  await writeFile(
    registryPath(book.root),
    `[volumes]\nprivate = ${JSON.stringify(book.changes)}\nwork = ${JSON.stringify(path)}\n`,
  );
  return path;
}

describe("key add", () => {
  test("creates the repository folder with a key record in a fresh volume and commits it", async () => {
    await withFreshLogbook(async (book) => {
      const result = ok(logbook(book, ["key", "add", "ABC", "--repo", "demo", "--volume", "private", "--json"]));
      const output = JSON.parse(result.stdout);
      assert.deepEqual(
        { ...output, commit: typeof output.commit },
        {
          repository: "demo",
          volume: "private",
          key: "ABC",
          ranges: [{ key: "ABC", first: 1, last: null }],
          commit: "string",
        },
      );
      assert.equal(
        await readFile(join(book.changes, "demo", "repository.toml"), "utf8"),
        'key = "ABC"\n\n[[ranges]]\nkey = "ABC"\nfirst = 1\n',
      );
      assert.deepEqual(subjects(book.changes), ["🔧 chore(logbook): record key ABC for demo", "start"]);
      assert.match(
        ok(logbook(book, ["key", "add", "ABD", "--repo", "other"])).stdout,
        /^other volume=private key=ABD ranges=ABD:1- commit [0-9a-f]{7}\n$/,
      );
    });
  });

  test("starts the range at the lowest number of existing folders and refuses another key", async () => {
    await withFreshLogbook(async (book) => {
      await seedChange(book, "legacy", "XYZ-0003-three");
      await seedChange(book, "legacy", "XYZ-0007-seven");
      const refused = logbook(book, ["key", "add", "QQQ", "--repo", "legacy", "--json"]);
      assert.equal(refused.status, 3);
      assert.equal(JSON.parse(refused.stdout).error.code, "refused");
      const result = ok(logbook(book, ["key", "add", "XYZ", "--repo", "legacy", "--json"]));
      assert.deepEqual(JSON.parse(result.stdout).ranges, [{ key: "XYZ", first: 3, last: null }]);
      ok(logbook(book, ["check"]));
    });
  });

  test("refuses a held key in any volume, an existing record, and an invalid key, and commits nothing", async () => {
    await withFreshLogbook(async (book) => {
      const work = await addWorkVolume(book);
      ok(logbook(book, ["key", "add", "ABC", "--repo", "demo", "--volume", "work"]));
      const before = { private: subjects(book.changes), work: subjects(work) };
      for (const args of [
        ["key", "add", "ABC", "--repo", "other", "--volume", "private"],
        ["key", "add", "ABD", "--repo", "demo"],
        ["key", "add", "AB", "--repo", "other", "--volume", "private"],
      ]) {
        const result = logbook(book, [...args, "--json"]);
        assert.equal(result.status, 3, args.join(" "));
        assert.equal(JSON.parse(result.stdout).error.code, "refused", args.join(" "));
      }
      assert.deepEqual({ private: subjects(book.changes), work: subjects(work) }, before);
      assert.equal(existsSync(join(book.changes, "other")), false);
    });
  });

  test("requires --volume for a new repository when more than one volume is registered", async () => {
    await withFreshLogbook(async (book) => {
      await addWorkVolume(book);
      const result = logbook(book, ["key", "add", "ABC", "--repo", "demo"]);
      assert.equal(result.status, 1);
      assert.equal(result.stderr, "ERROR: choose a volume with --volume; registered volumes: private, work\n");
    });
  });

  test("rejects a missing key, a missing --repo, and an unknown subcommand", async () => {
    await withFreshLogbook(async (book) => {
      assert.equal(logbook(book, ["key", "add", "--repo", "demo"]).stderr, "ERROR: key add requires a key\n");
      assert.equal(logbook(book, ["key", "add", "ABC"]).stderr, "ERROR: key add needs --repo\n");
      assert.match(logbook(book, ["key", "remove", "ABC"]).stderr, /^ERROR: key requires a subcommand: add/);
    });
  });
});

describe("key list", () => {
  test("lists the record that key add created", async () => {
    await withFreshLogbook(async (book) => {
      ok(logbook(book, ["key", "add", "ABC", "--repo", "demo", "--volume", "private"]));
      const result = ok(logbook(book, ["key", "list", "--json"]));
      assert.deepEqual(JSON.parse(result.stdout), [
        { repository: "demo", volume: "private", key: "ABC", ranges: [{ key: "ABC", first: 1, last: null }] },
      ]);
      assert.equal(ok(logbook(book, ["key", "list"])).stdout, "private:demo key=ABC ranges=ABC:1-\n");
    });
  });

  test("filters by --repo and --volume", async () => {
    await withFreshLogbook(async (book) => {
      await addWorkVolume(book);
      ok(logbook(book, ["key", "add", "ABC", "--repo", "demo", "--volume", "private"]));
      ok(logbook(book, ["key", "add", "WRK", "--repo", "tool", "--volume", "work"]));
      const keys = (args: string[]) =>
        JSON.parse(ok(logbook(book, ["key", "list", ...args, "--json"])).stdout).map(
          (entry: { volume: string; repository: string; key: string }) =>
            `${entry.volume}:${entry.repository}=${entry.key}`,
        );
      assert.deepEqual(keys([]), ["private:demo=ABC", "work:tool=WRK"]);
      assert.deepEqual(keys(["--repo", "tool"]), ["work:tool=WRK"]);
      assert.deepEqual(keys(["--volume", "private"]), ["private:demo=ABC"]);
      assert.deepEqual(keys(["--repo", "missing"]), []);
      assert.equal(ok(logbook(book, ["key", "list", "--repo", "missing"])).stdout, "No key records.\n");
      assert.equal(logbook(book, ["key", "list", "--volume", "nowhere"]).status, 2);
    });
  });
});

describe("new and next with key records", () => {
  const newIn = (key: string, repository: string, slug = "first") => [
    "new",
    key,
    "--repo",
    repository,
    "--slug",
    slug,
    "--title",
    "First",
  ];

  test("new creates the first change after key add and refuses another key, a held key, and a missing record", async () => {
    await withFreshLogbook(async (book) => {
      ok(logbook(book, ["key", "add", "ABC", "--repo", "demo", "--volume", "private"]));
      assert.match(
        ok(logbook(book, newIn("ABC", "demo"))).stdout,
        /^ABC-0001 volume=private spec=draft plan=draft commit /,
      );
      ok(logbook(book, ["key", "add", "OTH", "--repo", "other"]));
      const before = subjects(book.changes);
      for (const [args, message] of [
        [newIn("ABD", "demo", "second"), "ERROR: repository 'demo' uses key 'ABC', not 'ABD'\n"],
        [newIn("ABC", "other"), "ERROR: repository 'other' uses key 'OTH', not 'ABC'\n"],
        [
          newIn("NEW", "unrecorded"),
          "ERROR: repository 'unrecorded' has no key record; record its key first with: logbook key add <KEY> --repo unrecorded\n",
        ],
      ] as const) {
        const result = logbook(book, [...args]);
        assert.equal(result.status, 3, args.join(" "));
        assert.equal(result.stderr, message);
      }
      assert.deepEqual(subjects(book.changes), before);
      assert.equal(existsSync(join(book.changes, "unrecorded")), false);
    });
  });

  test("next gives the highest number plus 1 across a gap and refuses an unrecorded key", async () => {
    await withFreshLogbook(async (book) => {
      ok(logbook(book, ["key", "add", "ABC", "--repo", "demo"]));
      await seedChange(book, "demo", "ABC-0001-one");
      await seedChange(book, "demo", "ABC-0005-five");
      assert.equal(ok(logbook(book, ["next", "ABC"])).stdout, "ABC-0006\n");
      assert.equal(
        ok(logbook(book, ["next", "ABC", "--repo", "demo", "--slug", "six"])).stdout,
        "ABC-0006 private:demo/ABC-0006-six\n",
      );
      assert.match(ok(logbook(book, newIn("ABC", "demo", "six"))).stdout, /^ABC-0006 /);
      const refused = logbook(book, ["next", "ZZZ", "--json"]);
      assert.equal(refused.status, 3);
      assert.deepEqual(JSON.parse(refused.stdout).error.code, "refused");
      assert.match(JSON.parse(refused.stdout).error.message, /^no key record holds key 'ZZZ'/);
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
      assert.deepEqual(Object.keys(json), ["id", "volume", "document", "frontmatter", "body"]);
      assert.equal(json.volume, "private");
      assert.equal(json.id, "NLO-0001");
      assert.equal(json.document, "plan");
      assert.deepEqual(json.frontmatter, { status: "draft" });
      assert.match(json.body, /^# Plan: Example\n/);
    });
  });

  test("reports a missing document with exit code 2", async () => {
    await withLogbook(async (book) => {
      ok(logbook(book, NEW));
      const result = logbook(book, ["show", "NLO-0001", "--document", "tasks"]);
      assert.equal(result.status, 2);
      assert.equal(result.stderr, "ERROR: NLO-0001 has no tasks\n");
    });
  });

  test("leaves show without --document unchanged", async () => {
    await withLogbook(async (book) => {
      ok(logbook(book, NEW));
      assert.equal(
        ok(logbook(book, ["show", "NLO-0001"])).stdout,
        `private:nautilus-logbook/NLO-0001-example spec=draft:${FOLDER}/spec.md plan=draft:${FOLDER}/plan.md tasks=missing:${FOLDER}/tasks.md\n`,
      );
      const record = JSON.parse(ok(logbook(book, ["show", "NLO-0001", "--json"])).stdout);
      assert.equal(record.volume, "private");
      assert.equal(record.path, FOLDER);
      assert.equal(record.documents.spec.path, `${FOLDER}/spec.md`);
    });
  });

  test("returns the pushed volume remote, commit, and document paths in JSON", async () => {
    const outside = await mkdtemp(join(tmpdir(), "logbook-published-"));
    try {
      const remote = await bareRemote(outside, "remote.git", KEYS);
      await withLogbook(async (book) => {
        approvedChange(book);
        const result = JSON.parse(ok(logbook(book, ["show", "NLO-0001", "--json"], OFF)).stdout);
        assert.deepEqual(result.remote_location, {
          remote,
          commit: git(book.changes, "rev-parse", "HEAD"),
          paths: {
            spec: `${FOLDER}/spec.md`,
            plan: `${FOLDER}/plan.md`,
            tasks: `${FOLDER}/tasks.md`,
          },
        });
      }, remote);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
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

/** Checks a failure's exit code and its prose error on standard error. */
function fails(result: Run, exitCode: number, message: string | RegExp): void {
  assert.equal(result.status, exitCode, result.stdout + result.stderr);
  if (typeof message === "string") assert.equal(result.stderr, `ERROR: ${message}\n`);
  else assert.match(result.stderr, message);
}

describe("write", () => {
  test("replaces the body, keeps the frontmatter, and makes no commit for identical text", async () => {
    await withLogbook(async (book) => {
      ok(logbook(book, NEW));
      const result = ok(logbook(book, ["write", "NLO-0001", "spec"], { input: SPEC_BODY }));
      assert.match(result.stdout, /^NLO-0001 volume=private spec=draft plan=draft commit [0-9a-f]{7}\n$/);
      assert.equal(await read(book, "spec"), `---\nstatus: draft\n---\n\n${SPEC_BODY}`);
      assert.equal(subjects(book.changes)[0], "📝 docs(logbook): draft NLO-0001 spec");

      const again = ok(logbook(book, ["write", "NLO-0001", "spec", "--json"], { input: SPEC_BODY }));
      assert.deepEqual(JSON.parse(again.stdout), {
        id: "NLO-0001",
        volume: "private",
        documents: [],
        statuses: { spec: "draft", plan: "draft" },
        commit: null,
        warnings: [],
      });
      assert.equal(subjects(book.changes).length, 3);
    });
  });

  test("creates the task list only after approval and resets approvals on a change", async () => {
    await withLogbook(async (book) => {
      ok(logbook(book, NEW));
      fails(
        logbook(book, ["write", "NLO-0001", "tasks"], { input: TASKS_BODY }),
        3,
        "a task list needs an approved spec and plan in NLO-0001",
      );
      approvedChange(book);
      const result = ok(
        logbook(book, ["write", "NLO-0001", "plan", "--json"], { input: "# Plan: Example\n\nChanged.\n" }),
      );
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
      assert.equal(
        await read(book, "plan"),
        `---\nstatus: approved\napproved: ${today()}\n---\n\n# Plan: Example\n\nFixed.\n`,
      );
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
      const refusals: Array<[string[], number]> = [
        [["spec"], 1],
        [["tasks"], 3],
        [["spec", "plan", "tasks"], 1],
        [["plan", "nothing"], 1],
      ];
      for (const [kinds, exitCode] of refusals) {
        assert.equal(logbook(book, ["approve", "NLO-0001", ...kinds]).status, exitCode, kinds.join(" "));
      }
      const result = JSON.parse(ok(logbook(book, ["approve", "NLO-0001", "plan", "spec", "--json"])).stdout);
      assert.deepEqual(result.statuses, { spec: "approved", plan: "approved" });
      assert.match(await read(book, "spec"), new RegExp(`^---\\nstatus: approved\\napproved: ${today()}\\n---`));
      assert.equal(subjects(book.changes)[0], "📝 docs(logbook): approve NLO-0001 spec and plan");
      ok(logbook(book, ["write", "NLO-0001", "tasks"], { input: TASKS_BODY }));
      ok(logbook(book, ["approve", "NLO-0001", "tasks"]));
      assert.equal(await read(book, "tasks"), `---\nstatus: approved\napproved: ${today()}\n---\n\n${TASKS_BODY}`);
      assert.equal(subjects(book.changes)[0], "📝 docs(logbook): approve NLO-0001 tasks");
      fails(
        logbook(book, ["approve", "NLO-0001", "tasks"]),
        3,
        "cannot approve NLO-0001 tasks: its status is approved, not draft",
      );
    });
  });

  test("a task-list write returns warnings in JSON and prints WARNING lines on standard error", async () => {
    await withLogbook(async (book) => {
      approvedChange(book, false);
      const long = `# Tasks: Example\n\n- [ ] **T1 — Long.**\n  - Covers: ${"x".repeat(800)}\n`;
      const clean = JSON.parse(
        ok(logbook(book, ["write", "NLO-0001", "tasks", "--json"], { input: TASKS_BODY })).stdout,
      );
      assert.deepEqual(clean.warnings, []);
      const text = ok(logbook(book, ["write", "NLO-0001", "tasks"], { input: long }));
      assert.match(text.stderr, /^WARNING: tasks\.md: T1 has \d+ characters, over the limit of 800\n$/);
      assert.match(text.stdout, /^NLO-0001 volume=private /);
      const json = JSON.parse(
        ok(logbook(book, ["write", "NLO-0001", "tasks", "--json", "--fix", "again"], { input: long })).stdout,
      );
      assert.equal(json.warnings.length, 1);
      assert.match(json.warnings[0], /^tasks\.md: T1 has \d+ characters, over the limit of 800$/);
      const check = ok(logbook(book, ["check"]));
      assert.doesNotMatch(check.stdout + check.stderr, /characters/);
    });
  });

  test("done and abandon set the status and commit with their messages", async () => {
    await withLogbook(async (book) => {
      ok(logbook(book, NEW));
      fails(logbook(book, ["done", "NLO-0001"]), 3, "cannot mark NLO-0001 done: spec, plan, tasks must be approved");
      fails(logbook(book, ["abandon", "NLO-0001"]), 1, "--reason must be one non-empty line");
      approvedChange(book);
      assert.match(
        ok(logbook(book, ["done", "NLO-0001"])).stdout,
        /^NLO-0001 volume=private spec=done plan=approved tasks=approved commit /,
      );
      assert.match(await read(book, "spec"), new RegExp(`^---\\nstatus: done\\napproved: ${today()}\\n---`));
      assert.equal(subjects(book.changes)[0], "✅ chore(logbook): mark NLO-0001 done");
      const count = subjects(book.changes).length;
      fails(
        logbook(book, ["abandon", "NLO-0001", "--reason", "No longer needed"]),
        3,
        "cannot abandon NLO-0001: it is done",
      );
      fails(
        logbook(book, ["write", "NLO-0001", "spec"], { input: SPEC_BODY }),
        3,
        "cannot write to NLO-0001: it is done",
      );
      assert.match(await read(book, "spec"), /^---\nstatus: done\n/);
      assert.equal(subjects(book.changes).length, count);
      ok(logbook(book, ["abandon", "NLO-0002", "--reason", "No longer needed"]));
      const abandoned = await readFile(join(book.changes, "nautilus-logbook/NLO-0002-example/spec.md"), "utf8");
      assert.match(abandoned, /^---\nstatus: abandoned\nreason: No longer needed\n---/);
      assert.equal(subjects(book.changes)[0], "🚫 chore(logbook): abandon NLO-0002");
      fails(logbook(book, ["abandon", "NLO-0002", "--reason", "Again"]), 3, "cannot abandon NLO-0002: it is abandoned");
    });
  });

  test("record keeps the status and approval and names the branch or the merge request", async () => {
    await withLogbook(async (book) => {
      approvedChange(book, false);
      const branch = ["record", "NLO-0001", "--remote", "https://github.com/example/x.git", "--branch", "feat/x"];
      ok(logbook(book, branch));
      assert.match(
        await read(book, "spec"),
        /^---\nstatus: approved\napproved: .*\nremote: https:\/\/github\.com\/example\/x\.git\nbranch: feat\/x\n---/,
      );
      assert.equal(subjects(book.changes)[0], "🔗 chore(logbook): record NLO-0001 branch");
      const count = subjects(book.changes).length;
      ok(logbook(book, branch));
      assert.equal(subjects(book.changes).length, count);
      ok(
        logbook(book, [
          ...branch,
          "--merge-request",
          "https://github.com/example/x/pull/1",
          "--merge-request-status",
          "open",
        ]),
      );
      assert.match(
        await read(book, "spec"),
        /merge-request: https:\/\/github\.com\/example\/x\/pull\/1\nmerge-request-status: open\n---/,
      );
      assert.equal(subjects(book.changes)[0], "🔗 chore(logbook): record NLO-0001 merge request");
    });
  });

  test("record --ticket sets, replaces, and removes the ticket and keeps every approval", async () => {
    await withLogbook(async (book) => {
      approvedChange(book);
      const approvedDate = (await read(book, "spec")).match(/^approved: (.+)$/m)?.[1];
      const show = () => JSON.parse(ok(logbook(book, ["show", "NLO-0001", "--json"])).stdout);
      const result = JSON.parse(ok(logbook(book, ["record", "NLO-0001", "--ticket", "ABC-12", "--json"])).stdout);
      assert.deepEqual(result.statuses, { spec: "approved", plan: "approved", tasks: "approved" });
      assert.equal(show().ticket, "ABC-12");
      assert.equal(subjects(book.changes)[0], "🔗 chore(logbook): record ticket ABC-12 for NLO-0001");
      ok(logbook(book, ["record", "NLO-0001", "--ticket", "ABC-34"]));
      assert.equal(show().ticket, "ABC-34");
      ok(logbook(book, ["record", "NLO-0001", "--ticket", "none"]));
      assert.equal(show().ticket, null);
      assert.equal(subjects(book.changes)[0], "🔗 chore(logbook): remove ticket from NLO-0001");
      assert.equal(
        JSON.parse(ok(logbook(book, ["record", "NLO-0001", "--ticket", "none", "--json"])).stdout).commit,
        null,
      );
      assert.equal((await read(book, "spec")).match(/^approved: (.+)$/m)?.[1], approvedDate);
      assert.match(await read(book, "spec"), /^---\nstatus: approved\n/);
    });
  });

  test("record --ticket with a malformed ticket exits with usage and changes nothing", async () => {
    await withLogbook(async (book) => {
      approvedChange(book, false);
      const before = await readFile(join(book.changes, FOLDER, "spec.md"));
      const head = git(book.changes, "rev-parse", "HEAD");
      for (const ticket of ["abc-1", "ABC"]) {
        fails(logbook(book, ["record", "NLO-0001", "--ticket", ticket]), 1, "ticket must look like ABC-123");
        assert.deepEqual(await readFile(join(book.changes, FOLDER, "spec.md")), before);
        assert.equal(git(book.changes, "rev-parse", "HEAD"), head);
      }
    });
  });

  test("record --ticket on a claimed change exits with refused and changes nothing, also with --branch", async () => {
    await withLogbook(async (book) => {
      approvedChange(book);
      ok(logbook(book, ["record", "NLO-0001", "--ticket", "ABC-12"]));
      ok(logbook(book, ["claim", "NLO-0001", "--machine", "m1", "--branch", "feat/ABC-12"]));
      const before = await readFile(join(book.changes, FOLDER, "spec.md"));
      const head = git(book.changes, "rev-parse", "HEAD");
      for (const extra of [[], ["--branch", "feat/ABC-34"]]) {
        fails(
          logbook(book, ["record", "NLO-0001", "--ticket", "ABC-34", ...extra]),
          3,
          "cannot change the ticket of NLO-0001: it is claimed by m1",
        );
        assert.deepEqual(await readFile(join(book.changes, FOLDER, "spec.md")), before);
        assert.equal(git(book.changes, "rev-parse", "HEAD"), head);
      }
      ok(logbook(book, ["record", "NLO-0001", "--branch", "feat/ABC-12-x"]));
      assert.match(await read(book, "spec"), /branch: feat\/ABC-12-x/);
    });
  });

  test("record with an invalid harness type exits with code 1 and changes nothing", async () => {
    await withLogbook(async (book) => {
      approvedChange(book, false);
      const before = await readFile(join(book.changes, FOLDER, "spec.md"));
      const head = git(book.changes, "rev-parse", "HEAD");
      fails(logbook(book, ["record", "NLO-0001", "--harness-type", "Pi"]), 1, /harness-type must be a lowercase name/);
      assert.deepEqual(await readFile(join(book.changes, FOLDER, "spec.md")), before);
      assert.equal(git(book.changes, "rev-parse", "HEAD"), head);
      ok(logbook(book, ["record", "NLO-0001", "--harness-type", "pi"]));
      assert.match(await read(book, "spec"), /^---\nstatus: approved\napproved: .*\nharness-type: pi\n---/);
      assert.equal(subjects(book.changes)[0], "🔗 chore(logbook): record NLO-0001 branch");
    });
  });

  test("record sets and clears both new fields in one commit without changing approvals", async () => {
    await withLogbook(async (book) => {
      approvedChange(book);
      const commitsBefore = subjects(book.changes).length;
      const result = JSON.parse(
        ok(
          logbook(book, [
            "record",
            "NLO-0001",
            "--branch",
            "feat/x",
            "--harness-type",
            "pi",
            "--harness-model",
            "opus",
            "--review-request",
            "yes",
            "--json",
          ]),
        ).stdout,
      );
      assert.deepEqual(result.statuses, { spec: "approved", plan: "approved", tasks: "approved" });
      assert.match(
        await read(book, "spec"),
        /branch: feat\/x\nharness-type: pi\nharness-model: opus\nreview-request: yes\n---/,
      );
      assert.equal(subjects(book.changes).length, commitsBefore + 1);
      assert.equal(subjects(book.changes)[0], "🔗 chore(logbook): record NLO-0001 merge request");
      const approvedDate = (await read(book, "spec")).match(/^approved: (.+)$/m)?.[1];
      ok(logbook(book, ["record", "NLO-0001", "--harness-model", "anthropic/claude-sonnet-4.5"]));
      const record = JSON.parse(ok(logbook(book, ["show", "NLO-0001", "--json"])).stdout);
      assert.equal(record.harness_model, "anthropic/claude-sonnet-4.5");
      assert.equal(record.review_request, true);
      assert.equal((await read(book, "spec")).match(/^approved: (.+)$/m)?.[1], approvedDate);

      ok(logbook(book, ["record", "NLO-0001", "--harness-model", "none"]));
      ok(logbook(book, ["record", "NLO-0001", "--review-request", "no"]));
      const cleared = JSON.parse(ok(logbook(book, ["show", "NLO-0001", "--json"])).stdout);
      assert.equal(cleared.harness_model, null);
      assert.equal(cleared.review_request, false);
      assert.match(await read(book, "spec"), /^---\nstatus: approved\napproved: /);
    });
  });

  test("record rejects invalid new field values without writing", async () => {
    await withLogbook(async (book) => {
      approvedChange(book, false);
      const before = await readFile(join(book.changes, FOLDER, "spec.md"));
      const head = git(book.changes, "rev-parse", "HEAD");
      for (const model of ["a b", "", "a".repeat(101)]) {
        fails(logbook(book, ["record", "NLO-0001", "--harness-model", model]), 1, /harness-model|missing value/);
        assert.deepEqual(await readFile(join(book.changes, FOLDER, "spec.md")), before);
        assert.equal(git(book.changes, "rev-parse", "HEAD"), head);
      }
      fails(logbook(book, ["record", "NLO-0001", "--review-request", "maybe"]), 1, /review-request/);
      assert.deepEqual(await readFile(join(book.changes, FOLDER, "spec.md")), before);
      assert.equal(git(book.changes, "rev-parse", "HEAD"), head);
    });
  });

  test("record with credentials in the remote leaves spec.md unchanged and makes no commit", async () => {
    await withLogbook(async (book) => {
      approvedChange(book, false);
      const before = await readFile(join(book.changes, FOLDER, "spec.md"));
      const head = git(book.changes, "rev-parse", "HEAD");
      const result = logbook(book, [
        "record",
        "NLO-0001",
        "--remote",
        "https://user:token@github.com/example/x.git",
        "--branch",
        "feat/x",
      ]);
      fails(
        result,
        3,
        /^ERROR: logbook check fails after the write in volume 'private'; nothing was changed:\nvolume 'private': .*spec\.md: remote must be/,
      );
      assert.deepEqual(await readFile(join(book.changes, FOLDER, "spec.md")), before);
      assert.equal(git(book.changes, "rev-parse", "HEAD"), head);
      assert.equal(git(book.changes, "status", "--porcelain"), "");
    });
  });
});

describe("prerequisites, queue, unqueue, claim, and release", () => {
  test("each command runs and prints its line or JSON", async () => {
    await withLogbook(async (book) => {
      approvedChange(book);
      ok(logbook(book, ["new", "NLO", "--repo", "nautilus-logbook", "--slug", "second", "--title", "Second"]));
      const beforeInvalidQueue = subjects(book.changes).length;
      fails(
        logbook(book, ["queue", "NLO-0001", "--machine", "Laptop_1"]),
        1,
        "queue --machine must use lowercase letters, digits, dots, and hyphens, start with a letter or digit, and have at most 63 characters",
      );
      assert.equal(subjects(book.changes).length, beforeInvalidQueue);
      assert.doesNotMatch(await read(book, "spec"), /queued: yes/);

      const queued = JSON.parse(ok(logbook(book, ["queue", "NLO-0001", "--machine", "laptop-1", "--json"])).stdout);
      assert.deepEqual(
        { ...queued, commit: typeof queued.commit },
        {
          id: "NLO-0001",
          documents: ["spec"],
          statuses: { spec: "approved", plan: "approved", tasks: "approved" },
          commit: "string",
          volume: "private",
          warnings: [],
        },
      );
      assert.equal(subjects(book.changes)[0], "🔧 chore(logbook): queue NLO-0001 for laptop-1");
      assert.match(await read(book, "spec"), /\nqueued: yes\ntarget-machine: laptop-1\n---/);
      assert.equal(JSON.parse(ok(logbook(book, ["show", "NLO-0001", "--json"])).stdout).target_machine, "laptop-1");

      const claim = [
        "claim",
        "NLO-0001",
        "--machine",
        "laptop-1",
        "--remote",
        "https://github.com/example/x.git",
        "--branch",
        "feat/x",
      ];
      assert.match(
        ok(logbook(book, claim)).stdout,
        /^NLO-0001 volume=private spec=approved plan=approved tasks=approved commit [0-9a-f]{7}\n$/,
      );
      assert.match(
        await read(book, "spec"),
        /\nqueued: yes\ntarget-machine: laptop-1\nclaimed-by: laptop-1\nremote: https:\/\/github\.com\/example\/x\.git\nbranch: feat\/x\n---/,
      );
      assert.equal(subjects(book.changes)[0], "🔧 chore(logbook): claim NLO-0001 on laptop-1");
      assert.match(ok(logbook(book, claim)).stdout, / no change\n$/);
      fails(
        logbook(book, ["claim", "NLO-0001", "--machine", "desktop"]),
        3,
        "cannot claim NLO-0001: it is claimed by laptop-1",
      );
      fails(logbook(book, ["unqueue", "NLO-0001"]), 3, "cannot unqueue NLO-0001: it is claimed by laptop-1");

      assert.match(
        ok(logbook(book, ["release", "NLO-0001"])).stdout,
        /^NLO-0001 volume=private spec=approved .* commit [0-9a-f]{7}\n$/,
      );
      assert.equal(subjects(book.changes)[0], "🔧 chore(logbook): release NLO-0001 claim");
      assert.match(ok(logbook(book, ["unqueue", "NLO-0001"])).stdout, / commit [0-9a-f]{7}\n$/);
      assert.equal(subjects(book.changes)[0], "🔧 chore(logbook): unqueue NLO-0001");
      assert.doesNotMatch(await read(book, "spec"), /target-machine/);

      const set = JSON.parse(ok(logbook(book, ["prerequisites", "NLO-0001", "NLO-0002", "--json"])).stdout);
      assert.deepEqual(set.statuses, { spec: "draft", plan: "draft", tasks: "draft" });
      assert.equal(subjects(book.changes)[0], "📝 docs(logbook): set NLO-0001 prerequisites");
      const record = JSON.parse(ok(logbook(book, ["show", "NLO-0001", "--json"])).stdout);
      assert.deepEqual(record.prerequisites, [{ id: "NLO-0002", status: "draft" }]);
      assert.equal(record.queued, false);
      assert.equal(record.claimed_by, null);
      assert.equal(record.target_machine, null);
      ok(logbook(book, ["prerequisites", "NLO-0001"]));
      assert.doesNotMatch(await read(book, "spec"), /prerequisites/);
    });
  });

  test("claim records a branch without a remote in the same commit", async () => {
    await withLogbook(async (book) => {
      approvedChange(book);
      ok(logbook(book, ["claim", "NLO-0001", "--machine", "laptop-1", "--branch", "feat/x"]));
      assert.match(
        await read(book, "spec"),
        /^---\nstatus: approved\napproved: .*\nclaimed-by: laptop-1\nbranch: feat\/x\n---/,
      );
      assert.equal(subjects(book.changes)[0], "🔧 chore(logbook): claim NLO-0001 on laptop-1");
    });
  });

  test("refuses missing or unpaired options and invalid change IDs with exit code 1", async () => {
    await withLogbook(async (book) => {
      approvedChange(book);
      const count = subjects(book.changes).length;
      fails(logbook(book, ["claim", "NLO-0001"]), 1, "claim needs --machine");
      fails(
        logbook(book, ["claim", "NLO-0001", "--machine", "laptop-1", "--remote", "https://github.com/example/x.git"]),
        1,
        "claim needs --branch with --remote",
      );
      for (const command of ["queue", "unqueue", "release", "prerequisites"])
        fails(logbook(book, [command, "nlo-1"]), 1, "expected <KEY>-<NNNN>");
      fails(logbook(book, ["claim", "nlo-1", "--machine", "laptop-1"]), 1, "expected <KEY>-<NNNN>");
      fails(
        logbook(book, ["prerequisites", "NLO-0001", "nlo-1"]),
        3,
        /^ERROR: logbook check fails after the write in volume 'private'; nothing was changed:\n.*prerequisite 'nlo-1' is not a change ID/,
      );
      assert.equal(subjects(book.changes).length, count);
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
        fails(
          logbook(book, args, { input }),
          3,
          `uncommitted edits in private:${FOLDER}/spec.md; commit or discard them first`,
        );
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
      fails(
        logbook(book, ["done", "NLO-0001"]),
        3,
        `uncommitted edits in private:${FOLDER}/spec.md; commit or discard them first`,
      );
    });
  });

  test("stop with the setup hint without changes/ as a Git repository", async () => {
    await withLogbook(async (book) => {
      const folder = join(book.changes, FOLDER);
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, "spec.md"), "---\nstatus: draft\n---\n\n# Specification\n");
      await writeFile(join(folder, "plan.md"), "---\nstatus: draft\n---\n\n# Plan\n");
      await writeFile(join(book.changes, "nautilus-logbook", "repository.toml"), keyRecordText("NLO"));
      await mkdir(dirname(registryPath(book.root)), { recursive: true });
      await writeFile(registryPath(book.root), `[volumes]\nprivate = ${JSON.stringify(book.changes)}\n`);
      const hint = "volume 'private' is not a Git repository";
      for (const { args, input } of [{ args: NEW }, ...COMMANDS]) fails(logbook(book, args, { input }), 4, hint);
      await rm(book.changes, { recursive: true });
      fails(logbook(book, NEW), 4, hint);
    }, "none");
  });
});

type Remote = { outside: string; remote: string; a: Logbook; b: Logbook };

/** Two Logbooks whose changes/ are clones of one bare remote. */
async function withTwoClones(run: (setup: Remote) => Promise<void>): Promise<void> {
  const outside = await mkdtemp(join(tmpdir(), "logbook-sync-"));
  try {
    const remote = await bareRemote(outside, "remote.git", KEYS);
    const a = await makeLogbook(join(outside, "a", "logbook"), remote);
    const b = await makeLogbook(join(outside, "b", "logbook"), remote);
    await run({ outside, remote, a, b });
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
}

const OFF = { env: { NAUTILUS_LOGBOOK_SYNC_INTERVAL: "off" } };
const newChange = (key: string, repository: string, slug: string) => [
  "new",
  key,
  "--repo",
  repository,
  "--slug",
  slug,
  "--title",
  slug,
];
const ids = (book: Logbook, options = {}) =>
  JSON.parse(ok(logbook(book, ["list", "--json"], options)).stdout).map((record: { id: string }) => record.id);

describe("sync on write", () => {
  test("a write pulls before and pushes after; the other clone sees it after sync", async () => {
    await withTwoClones(async ({ remote, a, b }) => {
      const result = ok(logbook(a, NEW));
      assert.match(result.stdout, / commit [0-9a-f]{7} pushed\n$/);
      assert.equal(result.stderr, "");
      assert.equal(subjects(remote, "main")[0], "📝 docs(logbook): draft NLO-0001 spec and plan");
      assert.equal(ok(logbook(b, ["sync"])).stdout, "private: pulled\n");
      assert.deepEqual(ids(b), ["NLO-0001"]);

      ok(logbook(b, ["write", "NLO-0001", "spec"], { input: SPEC_BODY }));
      const json = JSON.parse(ok(logbook(a, ["approve", "NLO-0001", "spec", "plan", "--json"])).stdout);
      assert.deepEqual(json.sync, { pulled: true, pushed: true, warnings: [] });
      assert.deepEqual(subjects(remote, "main").slice(0, 3), [
        "📝 docs(logbook): approve NLO-0001 spec and plan",
        "📝 docs(logbook): draft NLO-0001 spec",
        "📝 docs(logbook): draft NLO-0001 spec and plan",
      ]);
    });
  });

  test("when both clones commit, the second write rebases once and both commits reach the remote", async () => {
    await withTwoClones(async ({ remote, a, b }) => {
      ok(logbook(b, newChange("NBR", "nautilus-bridge", "offline"), OFF));
      ok(logbook(a, NEW));
      const before = git(remote, "rev-parse", "main");
      ok(logbook(b, newChange("NBR", "nautilus-bridge", "online")));
      git(remote, "merge-base", "--is-ancestor", before, "main");
      assert.deepEqual(subjects(remote, "main").slice(0, 3), [
        "📝 docs(logbook): draft NBR-0002 spec and plan",
        "📝 docs(logbook): draft NBR-0001 spec and plan",
        "📝 docs(logbook): draft NLO-0001 spec and plan",
      ]);
      assert.deepEqual(ids(b), ["NBR-0001", "NBR-0002", "NLO-0001"]);
    });
  });

  test("a conflicting rebase is aborted and the command stops with the branch as before", async () => {
    await withTwoClones(async ({ remote, a, b }) => {
      ok(logbook(a, NEW));
      ok(logbook(b, ["sync"]));
      ok(logbook(a, ["write", "NLO-0001", "spec"], { input: "# Specification: Example\n\nFrom A.\n" }));
      ok(logbook(b, ["write", "NLO-0001", "spec"], { input: "# Specification: Example\n\nFrom B.\n", ...OFF }));
      const before = git(b.changes, "rev-parse", "HEAD");
      const remoteBefore = git(remote, "rev-parse", "main");
      const result = logbook(b, ["write", "NLO-0001", "plan"], { input: "# Plan: Example\n\nFrom B.\n" });
      fails(
        result,
        3,
        /^ERROR: the local commits in volume 'private' conflict with its remote; the rebase was aborted/,
      );
      assert.equal(git(b.changes, "rev-parse", "HEAD"), before);
      assert.equal(git(b.changes, "status", "--porcelain"), "");
      assert.equal(git(remote, "rev-parse", "main"), remoteBefore);
    });
  });

  test("a duplicate change ID from two clones stops after the rebase and pushes nothing", async () => {
    await withTwoClones(async ({ remote, a, b }) => {
      ok(logbook(b, newChange("NLO", "nautilus-logbook", "from-b"), OFF));
      ok(logbook(a, newChange("NLO", "nautilus-logbook", "from-a")));
      const remoteBefore = git(remote, "rev-parse", "main");
      const result = logbook(b, newChange("NLO", "nautilus-logbook", "third"));
      fails(result, 3, /change ID 'NLO-0001' is used by more than one change folder/);
      assert.equal(git(remote, "rev-parse", "main"), remoteBefore);
    });
  });

  test("an unreachable remote gives a warning and a local commit; a later sync pushes", async () => {
    await withTwoClones(async ({ outside, remote, a }) => {
      const moved = join(outside, "moved.git");
      git(a.changes, "remote", "set-url", "origin", moved);
      const result = ok(logbook(a, NEW));
      assert.match(result.stderr, /^WARNING: cannot reach the remote of volume 'private' \(.*\); working locally\n/);
      assert.match(
        result.stderr,
        /WARNING: cannot reach the remote of volume 'private' .*the commit stays local until a later write or logbook sync pushes it\n$/,
      );
      assert.equal(subjects(a.changes)[0], "📝 docs(logbook): draft NLO-0001 spec and plan");

      const offlineSync = ok(logbook(a, ["sync", "--json"]));
      assert.match(JSON.parse(offlineSync.stdout).warnings[0], /^volume 'private': cannot reach the remote/);
      git(outside, "clone", "--quiet", "--bare", remote, moved);
      assert.equal(ok(logbook(a, ["sync"])).stdout, "private: pushed\n");
      assert.equal(subjects(moved, "main")[0], "📝 docs(logbook): draft NLO-0001 spec and plan");
    });
  });

  test("sync reports pulled, pushed, nothing to do, no remote, and errors in text and JSON", async () => {
    await withTwoClones(async ({ a, b }) => {
      const json = (book: Logbook) => JSON.parse(ok(logbook(book, ["sync", "--json"])).stdout);
      assert.equal(ok(logbook(b, ["sync"])).stdout, "private: nothing to do\n");
      assert.deepEqual(json(b), {
        volumes: [{ volume: "private", outcome: "nothing to do", pulled: false, pushed: false }],
        warnings: [],
      });
      ok(logbook(a, NEW));
      assert.deepEqual(json(b), {
        volumes: [{ volume: "private", outcome: "pulled", pulled: true, pushed: false }],
        warnings: [],
      });
      ok(logbook(b, ["write", "NLO-0001", "spec"], { input: SPEC_BODY, ...OFF }));
      assert.deepEqual(json(b), {
        volumes: [{ volume: "private", outcome: "pushed", pulled: false, pushed: true }],
        warnings: [],
      });
      ok(logbook(b, ["write", "NLO-0001", "plan"], { input: "# Plan: Example\n\nB.\n", ...OFF }));
      ok(logbook(a, newChange("NBR", "nautilus-bridge", "other")));
      assert.equal(ok(logbook(b, ["sync"])).stdout, "private: pulled and pushed\n");
      assert.equal(ok(logbook(b, ["sync"], OFF)).stdout, "private: off\n");

      git(b.changes, "remote", "set-url", "origin", join(dirname(b.root), "missing.git"));
      const error = ok(logbook(b, ["sync", "--json"]));
      assert.match(JSON.parse(error.stdout).warnings[0], /^volume 'private': cannot reach the remote/);
    });
    await withLogbook(async (book) => {
      assert.equal(ok(logbook(book, ["sync"])).stdout, "private: no remote\n");
      assert.deepEqual(JSON.parse(ok(logbook(book, ["sync", "--json"])).stdout), {
        volumes: [{ volume: "private", outcome: "no remote", pulled: false, pushed: false }],
        warnings: [],
      });
    });
  });
});

describe("sync on read", () => {
  test("a held volume lock does not delay a read or expose remote changes", async () => {
    await withTwoClones(async ({ a, b }) => {
      ok(logbook(a, NEW));
      ok(logbook(b, newChange("NBR", "nautilus-bridge", "local"), OFF));
      const lockPath = join(b.changes, ".git", "logbook.lock");
      await writeFile(lockPath, `${process.pid}\n`);
      try {
        const started = Date.now();
        const result = ok(logbook(b, ["list"], { env: { NAUTILUS_LOGBOOK_SYNC_INTERVAL: "0" } }));
        assert.ok(Date.now() - started < 2000);
        assert.equal(result.stderr, "");
        assert.match(result.stdout, /nautilus-bridge\/NBR-0001-local/);
        assert.doesNotMatch(result.stdout, /nautilus-logbook\/NLO-0001-example/);
      } finally {
        await rm(lockPath, { force: true });
      }
    });
  });

  test("pushes an ahead volume on read and reports it as synced", async () => {
    await withTwoClones(async ({ b, remote }) => {
      ok(logbook(b, newChange("NBR", "nautilus-bridge", "ahead"), OFF));
      const result = ok(logbook(b, ["list"]));
      assert.match(result.stdout, /nautilus-bridge\/NBR-0001-ahead/);
      assert.equal(result.stderr, "");
      assert.ok(subjects(remote, "main").some((subject) => subject.includes("NBR-0001")));
      const [volume] = JSON.parse(ok(logbook(b, ["volumes", "--json"])).stdout);
      assert.deepEqual(volume.sync, {
        state: "synced",
        ahead: 0,
        behind: 0,
        last_fetch_seconds_ago: volume.sync.last_fetch_seconds_ago,
      });
    });
  });

  test("does not push an ahead volume with uncommitted document edits", async () => {
    await withTwoClones(async ({ b, remote }) => {
      ok(logbook(b, newChange("NBR", "nautilus-bridge", "dirty"), OFF));
      const path = join(b.changes, "nautilus-bridge", "NBR-0001-dirty", "spec.md");
      const dirtyText = `${await readFile(path, "utf8")}\nLocal edit.\n`;
      await writeFile(path, dirtyText);
      const head = git(b.changes, "rev-parse", "HEAD");
      const remoteHead = git(remote, "rev-parse", "main");

      const result = ok(logbook(b, ["list"], { env: { NAUTILUS_LOGBOOK_SYNC_INTERVAL: "0" } }));
      assert.match(result.stderr, /WARNING: volume 'private' has uncommitted edits; showing the local state/);
      assert.equal(git(b.changes, "rev-parse", "HEAD"), head);
      assert.equal(await readFile(path, "utf8"), dirtyText);
      assert.equal(git(remote, "rev-parse", "main"), remoteHead);
    });
  });

  test("reads pull only after the interval; 0 pulls every time and off never", async () => {
    await withTwoClones(async ({ a, b }) => {
      ok(logbook(b, ["sync"]));
      ok(logbook(a, NEW));
      const fresh = logbook(b, ["list"]);
      assert.equal(ok(fresh).stdout, "No changes.\n");
      assert.equal(fresh.stderr, "");
      assert.deepEqual(ids(b, { env: { NAUTILUS_LOGBOOK_SYNC_INTERVAL: "0" } }), ["NLO-0001"]);

      ok(logbook(a, newChange("NBR", "nautilus-bridge", "second")));
      const old = new Date(Date.now() - 60_000);
      await utimes(join(b.changes, ".git", "FETCH_HEAD"), old, old);
      assert.deepEqual(ids(b, OFF), ["NLO-0001"]);
      const pulled = ok(logbook(b, ["list"]));
      assert.equal(
        pulled.stdout,
        "private:nautilus-bridge/NBR-0001-second spec=draft plan=draft tasks=missing\nprivate:nautilus-logbook/NLO-0001-example spec=draft plan=draft tasks=missing\n",
      );
      assert.equal(pulled.stderr, "");

      ok(logbook(a, ["write", "NLO-0001", "spec"], { input: SPEC_BODY }));
      for (const args of [["show", "NLO-0001", "--document", "spec"], ["next", "NLO"], ["check"]]) {
        ok(logbook(b, args, { env: { NAUTILUS_LOGBOOK_SYNC_INTERVAL: "0" } }));
      }
      assert.equal(await read(b, "spec"), `---\nstatus: draft\n---\n\n${SPEC_BODY}`);
    });
  });

  test("aborts a conflicting read rebase and shows the unchanged local state", async () => {
    await withTwoClones(async ({ a, b, remote }) => {
      ok(logbook(a, NEW));
      ok(logbook(b, ["sync"]));
      ok(logbook(a, ["write", "NLO-0001", "spec"], { input: "# Specification: Example\n\nFrom A.\n" }));
      ok(
        logbook(b, ["write", "NLO-0001", "spec"], {
          input: "# Specification: Example\n\nFrom B.\n",
          ...OFF,
        }),
      );
      const head = git(b.changes, "rev-parse", "HEAD");
      const specPath = join(b.changes, FOLDER, "spec.md");
      const spec = await readFile(specPath, "utf8");
      const remoteHead = git(remote, "rev-parse", "main");

      const result = ok(logbook(b, ["list"], { env: { NAUTILUS_LOGBOOK_SYNC_INTERVAL: "0" } }));
      assert.match(result.stderr, /WARNING: .*volume 'private'.*conflict.*rebase was aborted/);
      assert.match(result.stdout, /nautilus-logbook\/NLO-0001-example/);
      assert.equal(git(b.changes, "rev-parse", "HEAD"), head);
      assert.equal(await readFile(specPath, "utf8"), spec);
      assert.equal(git(b.changes, "status", "--porcelain"), "");
      assert.equal(existsSync(join(b.changes, ".git", "rebase-merge")), false);
      assert.equal(existsSync(join(b.changes, ".git", "rebase-apply")), false);
      assert.equal(git(remote, "rev-parse", "main"), remoteHead);

      const [volume] = JSON.parse(ok(logbook(b, ["volumes", "--json"])).stdout);
      assert.equal(volume.sync.state, "diverged");
      const check = JSON.parse(
        ok(logbook(b, ["check", "--json"], { env: { NAUTILUS_LOGBOOK_SYNC_INTERVAL: "0" } })).stdout,
      );
      assert.match(check.warnings[0], /volume 'private'.*conflict.*rebase was aborted/);
    });
  });

  test("reads rebase disjoint changes and warn when the remote cannot be reached", async () => {
    await withTwoClones(async ({ a, b, remote }) => {
      ok(logbook(a, NEW));
      ok(logbook(b, newChange("NBR", "nautilus-bridge", "local"), OFF));
      const rebased = ok(logbook(b, ["list"], { env: { NAUTILUS_LOGBOOK_SYNC_INTERVAL: "0" } }));
      assert.match(rebased.stdout, /nautilus-bridge\/NBR-0001-local/);
      assert.match(rebased.stdout, /nautilus-logbook\/NLO-0001-example/);
      assert.equal(rebased.stderr, "");
      assert.ok(subjects(remote, "main").some((subject) => subject.includes("NBR-0001")));

      git(b.changes, "remote", "set-url", "origin", join(dirname(b.root), "missing.git"));
      const check = JSON.parse(
        ok(logbook(b, ["check", "--json"], { env: { NAUTILUS_LOGBOOK_SYNC_INTERVAL: "0" } })).stdout,
      );
      assert.equal(check.ok, true);
      assert.match(
        check.warnings[0],
        /^cannot reach the remote of volume 'private' \(.*\); showing the local state; the commit stays local/,
      );
    });
  });

  test("sync off keeps every read local and does not contact the remote", async () => {
    await withTwoClones(async ({ outside, a, b }) => {
      ok(logbook(b, newChange("NBR", "nautilus-bridge", "local"), OFF));
      ok(logbook(a, NEW));
      git(b.changes, "remote", "set-url", "origin", join(outside, "missing.git"));
      const head = git(b.changes, "rev-parse", "HEAD");
      const tracking = git(b.changes, "rev-parse", "origin/main");
      const reads = [["list"], ["show", "NBR-0001"], ["next", "NBR"], ["check"]];

      for (const args of reads) {
        const result = ok(logbook(b, args, OFF));
        assert.equal(result.stderr, "", args.join(" "));
        assert.doesNotMatch(result.stdout, /sync|pull|push/i, args.join(" "));
      }
      assert.equal(git(b.changes, "rev-parse", "HEAD"), head);
      assert.equal(git(b.changes, "rev-parse", "origin/main"), tracking);
    });
  });

  test("without a remote, every command works and prints nothing about syncing", async () => {
    await withLogbook(async (book) => {
      const runs: Array<{ args: string[]; input?: string }> = [
        { args: NEW },
        { args: ["list"] },
        { args: ["show", "NLO-0001"] },
        { args: ["show", "NLO-0001", "--document", "spec"] },
        { args: ["next", "NLO"] },
        { args: ["check"] },
        { args: ["write", "NLO-0001", "spec"], input: SPEC_BODY },
        { args: ["prerequisites", "NLO-0001"] },
        { args: ["approve", "NLO-0001", "spec", "plan"] },
        { args: ["write", "NLO-0001", "tasks"], input: TASKS_BODY },
        { args: ["approve", "NLO-0001", "tasks"] },
        { args: ["record", "NLO-0001", "--remote", "https://github.com/example/x.git", "--branch", "feat/x"] },
        { args: ["queue", "NLO-0001"] },
        { args: ["claim", "NLO-0001", "--machine", "laptop-1"] },
        { args: ["release", "NLO-0001"] },
        { args: ["unqueue", "NLO-0001"] },
        { args: ["done", "NLO-0001"] },
        { args: NEW },
        { args: ["abandon", "NLO-0002", "--reason", "Dropped"] },
      ];
      const reads = new Set(["list", "show", "next", "check"]);
      for (const [index, { args, input }] of runs.entries()) {
        // Reads run in text and JSON; each write runs once, in text or JSON.
        for (const json of reads.has(args[0]) ? [false, true] : [index % 2 === 1]) {
          const result = ok(
            logbook(book, json ? [...args, "--json"] : args, { input, env: { NAUTILUS_LOGBOOK_SYNC_INTERVAL: "0" } }),
          );
          assert.equal(result.stderr, "", args.join(" "));
          assert.doesNotMatch(result.stdout, /sync|pull|push/i, args.join(" "));
        }
      }
    });
  });
});

describe("typed errors", () => {
  /** Runs a failing command in text and JSON and checks both forms and the exit code. */
  function failsInBothForms(
    book: Logbook,
    args: string[],
    expected: { code: string; exitCode: number; message: string },
  ): void {
    const text = logbook(book, args);
    assert.equal(text.status, expected.exitCode, text.stdout + text.stderr);
    assert.equal(text.stdout, "");
    assert.equal(text.stderr, `ERROR: ${expected.message}\n`);

    const json = logbook(book, [...args, "--json"]);
    assert.equal(json.status, expected.exitCode, json.stdout + json.stderr);
    assert.equal(json.stderr, "");
    assert.deepEqual(JSON.parse(json.stdout), {
      error: { code: expected.code, message: expected.message, details: {} },
    });
  }

  test("prints one case of each category as an object with --json and as prose without, with its exit code", async () => {
    await withLogbook(async (book) => {
      ok(logbook(book, NEW));
      failsInBothForms(book, ["frobnicate"], { code: "usage", exitCode: 1, message: "unknown command: frobnicate" });
      failsInBothForms(book, ["show", "NLO-0001", "--document", "tasks"], {
        code: "not-found",
        exitCode: 2,
        message: "NLO-0001 has no tasks",
      });
      failsInBothForms(book, ["release", "NLO-0001"], {
        code: "refused",
        exitCode: 3,
        message: "cannot release NLO-0001: it is not claimed",
      });
      await writeFile(registryPath(book.root), "not toml\n");
      failsInBothForms(book, ["list"], {
        code: "external",
        exitCode: 4,
        message: `${registryPath(book.root)} has invalid TOML`,
      });
    });
  });

  test("check with errors prints its report and exits with 3", async () => {
    await withLogbook(async (book) => {
      ok(logbook(book, NEW));
      await writeFile(join(book.changes, FOLDER, "spec.md"), "---\nstatus: finished\n---\n\n# Specification\n");
      const text = logbook(book, ["check"]);
      assert.equal(text.status, 3, text.stdout + text.stderr);
      assert.match(text.stdout, /^ERROR: volume 'private': .*spec\.md: invalid or missing status/m);

      const json = logbook(book, ["check", "--json"]);
      assert.equal(json.status, 3, json.stdout + json.stderr);
      const report = JSON.parse(json.stdout) as { ok: boolean; errors: string[] };
      assert.equal(report.ok, false);
      assert.match(report.errors[0], /spec\.md: invalid or missing status/);
    });
  });
});

describe("specific error codes", () => {
  /** Runs a failing command with --json and returns its error object after checking the exit code. */
  function jsonError(
    result: Run,
    exitCode: number,
  ): { code: string; message: string; details: Record<string, unknown> } {
    assert.equal(result.status, exitCode, result.stdout + result.stderr);
    return (JSON.parse(result.stdout) as { error: { code: string; message: string; details: Record<string, unknown> } })
      .error;
  }

  test("change-not-found and volume-not-found exit with 2 and name the change or volume", async () => {
    await withLogbook(async (book) => {
      const change = jsonError(logbook(book, ["show", "NLO-0009", "--json"]), 2);
      assert.deepEqual(change, {
        code: "change-not-found",
        message: "change not found: NLO-0009",
        details: { change_id: "NLO-0009" },
      });
      const volume = jsonError(logbook(book, ["list", "--volume", "work", "--json"]), 2);
      assert.deepEqual(volume, {
        code: "volume-not-found",
        message: "unknown volume 'work'",
        details: { volume: "work" },
      });
    });
  });

  test("claim-held exits with 3 and names the machine that holds the claim", async () => {
    await withLogbook(async (book) => {
      approvedChange(book);
      ok(logbook(book, ["claim", "NLO-0001", "--machine", "laptop-1"]));
      const error = jsonError(logbook(book, ["claim", "NLO-0001", "--machine", "desktop", "--json"]), 3);
      assert.deepEqual(error, {
        code: "claim-held",
        message: "cannot claim NLO-0001: it is claimed by laptop-1",
        details: { change_id: "NLO-0001", claimed_by: "laptop-1", machine: "desktop" },
      });
    });
  });

  test("invalid-document exits with 3 and lists the check errors", async () => {
    await withLogbook(async (book) => {
      approvedChange(book, false);
      const args = [
        "record",
        "NLO-0001",
        "--remote",
        "https://user:token@github.com/example/x.git",
        "--branch",
        "feat/x",
        "--json",
      ];
      const error = jsonError(logbook(book, args), 3);
      assert.equal(error.code, "invalid-document");
      assert.deepEqual(Object.keys(error.details), ["change_id", "volume", "errors"]);
      assert.equal(error.details.change_id, "NLO-0001");
      assert.equal(error.details.volume, "private");
      assert.match((error.details.errors as string[])[0], /spec\.md: remote must be/);
    });
  });

  test("approval-order exits with 3 and names the documents to approve first", async () => {
    await withLogbook(async (book) => {
      ok(logbook(book, NEW));
      const error = jsonError(logbook(book, ["approve", "NLO-0001", "tasks", "--json"]), 3);
      assert.deepEqual(error, {
        code: "approval-order",
        message: "approving the task list needs an approved spec and plan in NLO-0001",
        details: { change_id: "NLO-0001", documents: ["spec", "plan"] },
      });
    });
  });

  test("remote-unreachable exits with 4 and names the volume", async () => {
    await withTwoClones(async ({ outside, a }) => {
      approvedChange(a);
      git(a.changes, "remote", "set-url", "origin", join(outside, "moved.git"));
      const error = jsonError(logbook(a, ["claim", "NLO-0001", "--machine", "laptop-1", "--json"]), 4);
      assert.equal(error.code, "remote-unreachable");
      assert.match(error.message, /^cannot reach the remote of volume 'private'/);
      assert.deepEqual(error.details, { volume: "private" });
    });
  });

  test("push-rejected exits with 3 and names the volume", async () => {
    await withTwoClones(async ({ remote, a }) => {
      approvedChange(a);
      const hook = join(remote, "hooks", "pre-receive");
      await writeFile(hook, "#!/bin/sh\nexit 1\n");
      await chmod(hook, 0o755);
      const error = jsonError(logbook(a, ["claim", "NLO-0001", "--machine", "laptop-1", "--json"]), 3);
      assert.deepEqual(error, {
        code: "push-rejected",
        message: "no claim was made: the remote of volume 'private' rejected the push again; run logbook sync",
        details: { volume: "private" },
      });
    });
  });
});

// The parser reads the same COMMANDS table as describe: each parse hook
// accepts exactly the options its entry lists, so the two cannot drift.
describe("parse hooks and the COMMANDS table", () => {
  for (const spec of COMMANDS) {
    test(`${spec.name} accepts every option its entry lists`, () => {
      assert.doesNotThrow(() => spec.parse([...positionalArgs(spec), ...optionArgs(spec, listedOptions(spec))]));
    });

    test(`${spec.name} rejects every option its entry does not list`, () => {
      const listed = new Set(listedOptions(spec));
      const unlisted = [...ALL_OPTIONS].filter(([name]) => !listed.has(name));
      for (const [name, schema] of unlisted) {
        const args = [...positionalArgs(spec), ...optionArgs(spec, listedOptions(spec)), ...optionArg(name, schema)];
        assert.throws(
          () => spec.parse(args),
          (error: unknown) => error instanceof CommandError && error.code === "usage",
          `${spec.name} --${name}`,
        );
      }
    });
  }
});

/** Every option any command lists, with its schema, and one that none lists. */
const ALL_OPTIONS = new Map<string, JsonSchema>([
  ...COMMANDS.flatMap((spec) => Object.entries((spec.options.properties ?? {}) as Record<string, JsonSchema>)),
  ["unlisted", {}],
]);

/** Sample values of options that have neither an enum nor a boolean type. */
const OPTION_SAMPLES: Record<string, string> = {
  repo: "nautilus-logbook",
  volume: "private",
  slug: "sample",
  title: "Sample",
  ticket: "D6Y-1234",
  fix: "typo",
  reason: "not needed",
  remote: "git@example.test:sample.git",
  branch: "feat/sample",
  "merge-request": "https://example.test/sample/1",
  "harness-type": "claude",
  "harness-model": "sonnet",
  machine: "desk-1",
  unlisted: "value",
};

/** Sample values of positional arguments, by their title. */
const POSITIONAL_SAMPLES: Record<string, string> = {
  "change-id": "NLO-0001",
  key: "NLO",
  document: "spec",
  name: "work",
  path: "/tmp/work",
};

function listedOptions(spec: CommandSpec): string[] {
  return Object.keys((spec.options.properties ?? {}) as Record<string, JsonSchema>);
}

/** The required positional arguments of a command, as samples. */
function positionalArgs(spec: CommandSpec): string[] {
  const items = (spec.arguments.prefixItems ?? []) as JsonSchema[];
  return items.slice(0, spec.arguments.minItems as number).map((item) => POSITIONAL_SAMPLES[item.title as string]!);
}

function optionArgs(spec: CommandSpec, names: string[]): string[] {
  const properties = (spec.options.properties ?? {}) as Record<string, JsonSchema>;
  return names.flatMap((name) => optionArg(name, properties[name] ?? {}));
}

/** One option with a valid sample value, or the flag alone for a boolean option. */
function optionArg(name: string, schema: JsonSchema): string[] {
  if (schema.type === "boolean") return [`--${name}`];
  const value = Array.isArray(schema.enum) ? String(schema.enum[0]) : OPTION_SAMPLES[name];
  assert.ok(value !== undefined, `no sample value for --${name}`);
  if (typeof schema.pattern === "string") assert.match(value, new RegExp(schema.pattern), `sample for --${name}`);
  return [`--${name}`, value];
}
