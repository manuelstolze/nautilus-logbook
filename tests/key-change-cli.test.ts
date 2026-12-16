import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";
import { git, subjects } from "./helpers/git.ts";
import { registryEnv, registryPath } from "./helpers/registry.ts";

// Key changes end to end: former change IDs, `key change`, reuse, the
// prerequisite rewrite, and `check`. The CLI runs as a process in a temporary
// Logbook whose volumes are real Git repositories.

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

type Logbook = { root: string; volumes: Record<string, string> };
type Run = { status: number | null; stdout: string; stderr: string };

/** A Logbook with these volumes, each an empty Git repository with one commit. */
async function makeLogbook(root: string, names: string[]): Promise<Logbook> {
  for (const folder of ["scripts", "src", "templates"])
    await cp(join(PROJECT_ROOT, folder), join(root, folder), { recursive: true });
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
  await mkdir(dirname(registryPath(root)), { recursive: true });
  await writeFile(registryPath(root), `[volumes]\n${lines.join("\n")}\n`);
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
  const env = { ...process.env, ...registryEnv(book.root) };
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
async function keyRecord(
  volume: string,
  repository: string,
  key: string,
  ranges: Array<[string, number, number?]>,
): Promise<void> {
  const text = ranges.map(
    ([rangeKey, first, last]) =>
      `[[ranges]]\nkey = "${rangeKey}"\nfirst = ${first}\n${last === undefined ? "" : `last = ${last}\n`}`,
  );
  await mkdir(join(volume, repository), { recursive: true });
  await writeFile(join(volume, repository, "repository.toml"), `key = "${key}"\n\n${text.join("\n")}`);
}

/** Writes a change folder with these frontmatters, in the order spec, plan, tasks. */
async function seed(
  volume: string,
  repository: string,
  folder: string,
  documents: { spec?: string; plan?: string; tasks?: string } = {},
): Promise<void> {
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

const APPROVED = {
  spec: "status: approved\napproved: 2026-11-01",
  plan: "status: approved\napproved: 2026-11-01",
  tasks: "status: approved\napproved: 2026-11-02",
};

/** Repository `demo` in `private` with ABC-0001 and ABC-0002, already renamed to XYZ in its key record. */
async function renamedDemo(book: Logbook): Promise<string> {
  const volume = book.volumes.private;
  await keyRecord(volume, "demo", "XYZ", [
    ["ABC", 1, 2],
    ["XYZ", 1],
  ]);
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
      assert.deepEqual(
        listed.map((entry: any) => [entry.id, entry.former_ids, entry.path]),
        [
          ["XYZ-0001", ["ABC-0001"], "demo/ABC-0001-one"],
          ["XYZ-0002", ["ABC-0002"], "demo/ABC-0002-two"],
        ],
      );
      assert.equal(
        ok(logbook(book, ["list"])).stdout.split("\n")[0],
        "private:demo/ABC-0001-one id=XYZ-0001 former-ids=ABC-0001 spec=draft plan=draft tasks=missing",
      );
      ok(logbook(book, ["check"]));
    });
  });

  test("approve, write, record, queue, and prerequisites given a former ID change the same change", async () => {
    await withLogbook(async (book) => {
      const volume = await renamedDemo(book);
      assert.match(
        ok(logbook(book, ["approve", "ABC-0002", "spec", "plan"])).stdout,
        /^XYZ-0002 volume=private spec=approved plan=approved commit /,
      );
      assert.equal(subjects(volume)[0], "📝 docs(logbook): approve XYZ-0002 spec and plan");
      ok(logbook(book, ["write", "ABC-0002", "tasks"], "# Tasks\n\n- [ ] **T1** — Do it.\n"));
      ok(logbook(book, ["approve", "ABC-0002", "tasks"]));
      ok(logbook(book, ["record", "ABC-0002", "--branch", "feat/XYZ-0002-two"]));
      ok(logbook(book, ["queue", "ABC-0002"]));
      const spec = await read(volume, "demo/ABC-0002-two/spec.md");
      assert.match(
        spec,
        /^---\nstatus: approved\napproved: \d{4}-\d{2}-\d{2}\nbranch: feat\/XYZ-0002-two\nqueued: yes\n---/,
      );
      ok(logbook(book, ["unqueue", "ABC-0002"]));

      ok(logbook(book, ["prerequisites", "ABC-0002", "ABC-0001"]));
      assert.match(await read(volume, "demo/ABC-0002-two/spec.md"), /\nprerequisites: XYZ-0001\n/);
      assert.deepEqual(json(book, ["show", "XYZ-0002"]).prerequisites, [{ id: "XYZ-0001", status: "draft" }]);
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

/** Repository `demo` in `private` with key ABC and changes ABC-0001 and ABC-0002 in draft. */
async function abcDemo(book: Logbook): Promise<string> {
  const volume = book.volumes.private;
  await keyRecord(volume, "demo", "ABC", [["ABC", 1]]);
  await seed(volume, "demo", "ABC-0001-one");
  await seed(volume, "demo", "ABC-0002-two");
  commitAll(volume);
  return volume;
}

const newIn = (key: string, repository: string, slug = "next") => [
  "new",
  key,
  "--repo",
  repository,
  "--slug",
  slug,
  "--title",
  "Next",
];

describe("key change", () => {
  test("keeps numbers and folders, closes the old range, and numbers new changes after them", async () => {
    await withLogbook(async (book) => {
      const volume = await abcDemo(book);
      const result = json(book, ["key", "change", "XYZ", "--repo", "demo"]);
      assert.deepEqual(
        { ...result, commit: typeof result.commit },
        {
          repository: "demo",
          volume: "private",
          key: "XYZ",
          ranges: [
            { key: "ABC", first: 1, last: 2 },
            { key: "XYZ", first: 1, last: null },
          ],
          commit: "string",
          rewritten: [],
          warnings: [],
        },
      );
      assert.equal(subjects(volume)[0], "🔧 chore(logbook): change key ABC to XYZ for demo");
      assert.equal(
        await read(volume, "demo/repository.toml"),
        'key = "XYZ"\n\n[[ranges]]\nkey = "ABC"\nfirst = 1\nlast = 2\n\n[[ranges]]\nkey = "XYZ"\nfirst = 1\n',
      );
      assert.deepEqual(json(book, ["key", "list"]), [
        {
          repository: "demo",
          volume: "private",
          key: "XYZ",
          ranges: [
            { key: "ABC", first: 1, last: 2 },
            { key: "XYZ", first: 1, last: null },
          ],
        },
      ]);
      assert.deepEqual(
        json(book, ["list"]).map((entry: any) => [entry.id, entry.former_ids, entry.path]),
        [
          ["XYZ-0001", ["ABC-0001"], "demo/ABC-0001-one"],
          ["XYZ-0002", ["ABC-0002"], "demo/ABC-0002-two"],
        ],
      );
      assert.match(ok(logbook(book, newIn("XYZ", "demo"))).stdout, /^XYZ-0003 volume=private /);
      assert.deepEqual(json(book, ["show", "XYZ-0003"]).former_ids, []);
      ok(logbook(book, ["check"]));
    });
  });

  test("prints the new record as text", async () => {
    await withLogbook(async (book) => {
      await abcDemo(book);
      assert.match(
        ok(logbook(book, ["key", "change", "XYZ", "--repo", "demo"])).stdout,
        /^demo volume=private key=XYZ ranges=ABC:1-2,XYZ:1- commit [0-9a-f]{7}\n$/,
      );
    });
  });

  test("releases a key that no change uses, so another repository takes it without --reuse", async () => {
    await withLogbook(async (book) => {
      const volume = book.volumes.private;
      await keyRecord(volume, "demo", "ABC", [["ABC", 1]]);
      commitAll(volume);
      assert.deepEqual(json(book, ["key", "change", "ABD", "--repo", "demo"]).ranges, [
        { key: "ABD", first: 1, last: null },
      ]);
      assert.deepEqual(json(book, ["key", "add", "ABC", "--repo", "other"]).ranges, [
        { key: "ABC", first: 1, last: null },
      ]);
      ok(logbook(book, ["check"]));
    });
  });

  test("refuses an invalid or unchanged key, a held key, a former key without --reuse, and a queued or claimed change, committing nothing", async () => {
    await withLogbook(async (book) => {
      const volume = await abcDemo(book);
      await keyRecord(volume, "other", "OTH", [["OTH", 1]]);
      await keyRecord(volume, "old", "NEW", [
        ["FRM", 1, 4],
        ["NEW", 1],
      ]);
      await seed(volume, "old", "FRM-0001-first");
      commitAll(volume);
      const before = subjects(volume);
      const refusals: Array<[string[], number, string, RegExp]> = [
        [["key", "change", "ABC", "--repo", "demo"], 3, "refused", /^repository 'demo' already uses key 'ABC'$/],
        [["key", "change", "ab", "--repo", "demo"], 3, "refused", /^invalid repository key: ab/],
        [
          ["key", "change", "OTH", "--repo", "demo"],
          3,
          "refused",
          /^repository key 'OTH' is already held by private:other$/,
        ],
        [
          ["key", "change", "FRM", "--repo", "demo"],
          3,
          "refused",
          /^repository key 'FRM' is a former key of private:old; take it again with --reuse$/,
        ],
        [["key", "change", "XYZ"], 1, "usage", /^key change needs --repo$/],
        [["key", "change", "--repo", "demo"], 1, "usage", /^key change requires a key$/],
      ];
      for (const [args, status, code, message] of refusals) {
        const result = logbook(book, [...args, "--json"]);
        assert.equal(result.status, status, args.join(" "));
        const error = JSON.parse(result.stdout).error;
        assert.equal(error.code, code, args.join(" "));
        assert.match(error.message, message);
      }
      assert.deepEqual(subjects(volume), before);

      await seed(volume, "demo", "ABC-0002-two", { ...APPROVED, spec: `${APPROVED.spec}\nqueued: yes` });
      commitAll(volume, "queue");
      const queued = logbook(book, ["key", "change", "XYZ", "--repo", "demo"]);
      assert.equal(queued.status, 3);
      assert.equal(queued.stderr, "ERROR: cannot change the key of repository 'demo': ABC-0002 is queued\n");
      await seed(volume, "demo", "ABC-0002-two", { ...APPROVED, spec: `${APPROVED.spec}\nclaimed-by: laptop-1` });
      commitAll(volume, "claim");
      const claimed = logbook(book, ["key", "change", "XYZ", "--repo", "demo"]);
      assert.equal(claimed.status, 3);
      assert.equal(
        claimed.stderr,
        "ERROR: cannot change the key of repository 'demo': ABC-0002 is claimed by laptop-1\n",
      );
      assert.equal(subjects(volume)[0], "claim");
      assert.match(await read(volume, "demo/repository.toml"), /^key = "ABC"/);
    });
  });
});

describe("key add --reuse", () => {
  test("takes a former key after its highest number, and both former and reused IDs resolve to their own repositories", async () => {
    await withLogbook(async (book) => {
      const volume = await abcDemo(book);
      ok(logbook(book, ["key", "change", "XYZ", "--repo", "demo"]));
      const before = subjects(volume);
      const refused = logbook(book, ["key", "add", "ABC", "--repo", "other", "--json"]);
      assert.equal(refused.status, 3);
      assert.deepEqual(JSON.parse(refused.stdout).error, {
        code: "refused",
        message: "repository key 'ABC' is a former key of private:demo; take it again with --reuse",
        details: {},
      });
      assert.deepEqual(subjects(volume), before);

      assert.deepEqual(json(book, ["key", "add", "ABC", "--repo", "other", "--reuse"]).ranges, [
        { key: "ABC", first: 3, last: null },
      ]);
      assert.match(ok(logbook(book, newIn("ABC", "other", "reused"))).stdout, /^ABC-0003 volume=private /);
      const reused = json(book, ["show", "ABC-0003"]);
      assert.equal(reused.repository, "other");
      assert.deepEqual(reused.former_ids, []);
      const former = json(book, ["show", "ABC-0001"]);
      assert.equal(former.repository, "demo");
      assert.equal(former.id, "XYZ-0001");
      ok(logbook(book, ["check"]));
    });
  });

  test("refuses another repository's current key even with --reuse and names it", async () => {
    await withLogbook(async (book) => {
      await abcDemo(book);
      const result = logbook(book, ["key", "add", "ABC", "--repo", "other", "--reuse"]);
      assert.equal(result.status, 3);
      assert.equal(result.stderr, "ERROR: repository key 'ABC' is already held by private:demo\n");
    });
  });
});

describe("prerequisite rewrite", () => {
  test("rewrites a cross-volume reference that an open change already held, and refuses a new one", async () => {
    await withLogbook(
      async (book) => {
        const volume = await abcDemo(book);
        const work = book.volumes.work;
        await keyRecord(work, "tool", "TOL", [["TOL", 1]]);
        // Written before the rule: an open change in `work` that names a change in `private`.
        await seed(work, "tool", "TOL-0001-open", { spec: "status: draft\nprerequisites: ABC-0001" });
        commitAll(work);

        const result = json(book, ["key", "change", "XYZ", "--repo", "demo"]);
        assert.deepEqual(result.rewritten, ["TOL-0001"]);
        assert.match(await read(work, "tool/TOL-0001-open/spec.md"), /\nprerequisites: XYZ-0001\n/);
        assert.equal(subjects(volume)[0], "🔧 chore(logbook): change key ABC to XYZ for demo");

        const before = await read(work, "tool/TOL-0001-open/plan.md");
        const refused = logbook(book, ["write", "TOL-0001", "plan"], "# Plan\n\nSee ABC-0002.\n");
        assert.equal(refused.status, 3);
        assert.equal(
          refused.stderr,
          [
            "ERROR: logbook check fails after the write in volume 'work'; nothing was changed:",
            "volume 'work': tool/TOL-0001-open/plan.md: body names change 'XYZ-0002' (written 'ABC-0002') in volume 'private'; a change may name only changes in its own volume",
            "",
          ].join("\n"),
        );
        assert.equal(await read(work, "tool/TOL-0001-open/plan.md"), before);
        const check = logbook(book, ["check"]);
        assert.equal(check.status, 3);
        assert.match(
          check.stdout + check.stderr,
          /tool\/TOL-0001-open\/spec\.md: field prerequisites names change 'XYZ-0001' in volume 'private'/,
        );
      },
      ["private", "work"],
    );
  });

  test("rewrites approved and done dependents in every volume to current IDs and keeps their approvals", async () => {
    await withLogbook(
      async (book) => {
        const volume = await abcDemo(book);
        await keyRecord(volume, "same", "SAM", [["SAM", 1]]);
        await seed(volume, "same", "SAM-0001-draft", { spec: "status: draft\nprerequisites: ABC-0002" });
        await seed(volume, "same", "SAM-0002-approved", {
          ...APPROVED,
          spec: `${APPROVED.spec}\nprerequisites: ABC-0001\nqueued: yes\ntarget-machine: laptop-1`,
        });
        commitAll(volume);
        const work = book.volumes.work;
        await keyRecord(work, "tool", "TOL", [["TOL", 1]]);
        await seed(work, "tool", "TOL-0001-plain");
        await seed(work, "tool", "TOL-0002-done", {
          ...APPROVED,
          spec: "status: done\napproved: 2026-11-01\nprerequisites: ABC-0001, TOL-0001",
        });
        await seed(work, "tool", "TOL-0003-other", { spec: "status: draft\nprerequisites: TOL-0001" });
        commitAll(work);
        const otherBefore = await read(work, "tool/TOL-0003-other/spec.md");

        const result = json(book, ["key", "change", "XYZ", "--repo", "demo"]);
        assert.deepEqual(result.rewritten, ["SAM-0001", "SAM-0002", "TOL-0002"]);
        assert.deepEqual(result.warnings, []);
        assert.equal(
          await read(volume, "same/SAM-0002-approved/spec.md"),
          "---\nstatus: approved\napproved: 2026-11-01\nprerequisites: XYZ-0001\nqueued: yes\ntarget-machine: laptop-1\n---\n\n# spec\n",
        );
        assert.equal(
          await read(work, "tool/TOL-0002-done/spec.md"),
          "---\nstatus: done\napproved: 2026-11-01\nprerequisites: XYZ-0001, TOL-0001\n---\n\n# spec\n",
        );
        assert.equal(await read(work, "tool/TOL-0003-other/spec.md"), otherBefore);
        assert.match(
          await read(volume, "same/SAM-0001-draft/spec.md"),
          /^---\nstatus: draft\nprerequisites: XYZ-0002\n---/,
        );
        assert.deepEqual(subjects(work).slice(0, 2), ["📝 docs(logbook): rewrite prerequisites for ABC → XYZ", "seed"]);
        assert.deepEqual(subjects(volume).slice(0, 2), [
          "📝 docs(logbook): rewrite prerequisites for ABC → XYZ",
          "🔧 chore(logbook): change key ABC to XYZ for demo",
        ]);
        assert.equal(git(work, "show", "--name-only", "--format=", "HEAD"), "tool/TOL-0002-done/spec.md");

        const approved = json(book, ["show", "SAM-0002"]);
        assert.equal(approved.documents.spec.status, "approved");
        assert.equal(approved.queued, true);
        assert.deepEqual(approved.prerequisites, [{ id: "XYZ-0001", status: "draft" }]);
        assert.equal(json(book, ["show", "TOL-0002"]).documents.spec.status, "done");
        ok(logbook(book, ["check"]));
      },
      ["private", "work"],
    );
  });
});
