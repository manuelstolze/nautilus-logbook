import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { abandon } from "../src/commands/abandon.ts";
import { check } from "../src/commands/check.ts";
import { addKey } from "../src/commands/key-add.ts";
import { list } from "../src/commands/list.ts";
import { next } from "../src/commands/next.ts";
import { prerequisites } from "../src/commands/prerequisites.ts";
import { queue, unqueue } from "../src/commands/queue.ts";
import { record } from "../src/commands/record.ts";
import { release } from "../src/commands/release.ts";
import { show } from "../src/commands/show.ts";
import { DEFAULT_SYNC_SETTING } from "../src/commands/sync.ts";
import { writeDocument } from "../src/commands/write.ts";
import { exitCodeOf, LogbookError } from "../src/domain/errors.ts";
import { failure } from "./helpers/errors.ts";
import { FakeGit } from "./fakes/fake-git.ts";
import { documentText, MemoryStore } from "./fakes/memory-store.ts";
import { oneVolume } from "./fakes/volume-ports.ts";
import type { VolumePorts } from "../src/commands/ports.ts";

// The use cases through the in-memory change store, without temporary folders.

const APPROVED = { spec: "status: approved\napproved: 2026-11-01", plan: "status: approved\napproved: 2026-11-01" };

function sampleStore(): MemoryStore {
  return new MemoryStore()
    .setKeyRecord("nautilus-bridge", "NBR")
    .setKeyRecord("nautilus-logbook", "NLO")
    .addChange("nautilus-bridge", "NBR-0001-first-change", {
      ...APPROVED,
      tasks: "status: approved\napproved: 2026-11-02",
    })
    .addChange("nautilus-bridge", "NBR-0003-after-gap")
    .addChange("nautilus-logbook", "NLO-0001-with-fields", {
      ...APPROVED,
      spec: `${APPROVED.spec}\nticket: NLO-7\nremote: https://example.com/logbook.git\nbranch: feat/x`,
    });
}

describe("list", () => {
  test("lists every change in folder order", async () => {
    const result = await list(oneVolume(sampleStore(), new FakeGit()));
    assert.equal(result.exitCode, 0);
    assert.deepEqual(
      result.records.map((record) => record.id),
      ["NBR-0001", "NBR-0003", "NLO-0001"],
    );
  });

  test("filters by repository and by status", async () => {
    const store = sampleStore();
    const byRepository = await list(oneVolume(store), { repository: "nautilus-logbook" });
    assert.deepEqual(
      byRepository.records.map((record) => record.id),
      ["NLO-0001"],
    );
    const byStatus = await list(oneVolume(store), { status: "draft" });
    assert.deepEqual(
      byStatus.records.map((record) => record.id),
      ["NBR-0003"],
    );
    const missingTasks = await list(oneVolume(store), { repository: "nautilus-bridge", status: "missing" });
    assert.deepEqual(
      missingTasks.records.map((record) => record.id),
      ["NBR-0003"],
    );
  });

  test("skips folders that are not change folders", async () => {
    const store = sampleStore().addChange("nautilus-bridge", "notes");
    const result = await list(oneVolume(store));
    assert.deepEqual(
      result.records.map((record) => record.id),
      ["NBR-0001", "NBR-0003", "NLO-0001"],
    );
  });

  test("an empty Logbook without changes/ has no changes", async () => {
    const store = sampleStore();
    store.changesExists = false;
    assert.deepEqual(await list(oneVolume(store)), { exitCode: 0, records: [] });
  });
});

describe("show", () => {
  test("returns the record with document statuses and paths", async () => {
    const result = await show(oneVolume(sampleStore(), new FakeGit()), "NLO-0001");
    assert.equal(result.exitCode, 0);
    assert.deepEqual(result.record, {
      id: "NLO-0001",
      former_ids: [],
      volume: "private",
      key: "NLO",
      ticket: "NLO-7",
      remote: "https://example.com/logbook.git",
      branch: "feat/x",
      merge_request: null,
      merge_request_status: null,
      harness_type: null,
      harness_model: null,
      review_request: false,
      prerequisites: [],
      queued: false,
      claimed_by: null,
      target_machine: null,
      repository: "nautilus-logbook",
      number: "0001",
      slug: "with-fields",
      path: "nautilus-logbook/NLO-0001-with-fields",
      documents: {
        spec: { status: "approved", path: "nautilus-logbook/NLO-0001-with-fields/spec.md" },
        plan: { status: "approved", path: "nautilus-logbook/NLO-0001-with-fields/plan.md" },
        tasks: { status: "missing", path: "nautilus-logbook/NLO-0001-with-fields/tasks.md" },
      },
    });
  });

  test("returns a remote location with volume-relative paths and a null missing document", async () => {
    const git = new FakeGit();
    const result = await show(oneVolume(sampleStore(), git), "NLO-0001");
    assert.deepEqual(result.remote_location, {
      remote: git.remoteUrl,
      commit: "base",
      paths: {
        spec: "nautilus-logbook/NLO-0001-with-fields/spec.md",
        plan: "nautilus-logbook/NLO-0001-with-fields/plan.md",
        tasks: null,
      },
    });
  });

  test("returns no remote location without a published head and strips URL credentials", async () => {
    const git = new FakeGit();
    const ports = oneVolume(sampleStore(), git);
    git.upstreamName = null;
    assert.equal((await show(ports, "NLO-0001")).remote_location, null);

    git.upstreamName = "origin/main";
    git.local.push("unpublished");
    assert.equal((await show(ports, "NLO-0001")).remote_location, null);

    git.local.pop();
    git.repository = false;
    assert.equal((await show(ports, "NLO-0001")).remote_location, null);

    git.repository = true;
    git.remoteUrl = "https://user:token@example.com/a/b.git";
    assert.equal((await show(ports, "NLO-0001")).remote_location?.remote, "https://example.com/a/b.git");
  });

  test("resolves the prerequisites and returns the queue flag and the claim", async () => {
    const store = sampleStore().addChange("nautilus-logbook", "NLO-0002-later", {
      spec: "status: draft\nprerequisites: NBR-0001, NLO-9999, NBR-0003\nqueued: yes\ntarget-machine: laptop-1\nclaimed-by: laptop-1",
      plan: "status: draft",
    });
    const { record } = await show(oneVolume(store), "NLO-0002");
    assert.deepEqual(record.prerequisites, [
      { id: "NBR-0001", status: "approved" },
      { id: "NLO-9999", status: null },
      { id: "NBR-0003", status: "draft" },
    ]);
    assert.equal(record.queued, true);
    assert.equal(record.claimed_by, "laptop-1");
    assert.equal(record.target_machine, "laptop-1");
  });

  test("reports unreadable and invalid documents as invalid", async () => {
    const store = sampleStore()
      .setReadError("nautilus-bridge", "NBR-0003-after-gap", "spec", "TypeError: bad bytes")
      .setDocument("nautilus-bridge", "NBR-0003-after-gap", "plan", "no frontmatter\n");
    const { record } = await show(oneVolume(store), "NBR-0003");
    assert.equal(record.documents.spec.status, "invalid");
    assert.equal(record.documents.plan.status, "invalid");
    assert.equal(record.ticket, null);
  });

  test("rejects an invalid change ID", async () => {
    await assert.rejects(show(oneVolume(sampleStore(), new FakeGit()), "NBR-1"), failure("expected <KEY>-<NNNN>"));
  });

  test("rejects an unknown change", async () => {
    await assert.rejects(
      show(oneVolume(sampleStore(), new FakeGit()), "NBR-0002"),
      failure("change not found: NBR-0002"),
    );
  });

  test("rejects a change ID used twice", async () => {
    const store = sampleStore().addChange("nautilus-charts", "NBR-0001-copy");
    await assert.rejects(
      show(oneVolume(store), "NBR-0001"),
      failure(
        "change ID 'NBR-0001' is used by more than one change folder: " +
          "private:nautilus-bridge/NBR-0001-first-change, private:nautilus-charts/NBR-0001-copy",
      ),
    );
  });
});

describe("next", () => {
  test("gives the highest number plus 1 and skips the gap", async () => {
    assert.deepEqual(await next(oneVolume(sampleStore(), new FakeGit()), { key: "NBR" }), {
      exitCode: 0,
      key: "NBR",
      next: "NBR-0004",
    });
  });

  test("starts a recorded key without changes at 0001", async () => {
    const store = sampleStore().setKeyRecord("nautilus-charts", "NCH");
    assert.deepEqual(await next(oneVolume(store, new FakeGit()), { key: "NCH" }), {
      exitCode: 0,
      key: "NCH",
      next: "NCH-0001",
    });
  });

  test("refuses a key that no key record holds", async () => {
    await assert.rejects(
      next(oneVolume(sampleStore(), new FakeGit()), { key: "ZZZ" }),
      failure(
        "no key record holds key 'ZZZ'; record it first with: logbook key add ZZZ --repo <repository-id>",
        "refused",
      ),
    );
  });

  test("returns the change folder path with a repository and slug", async () => {
    const result = await next(oneVolume(sampleStore(), new FakeGit()), {
      key: "NLO",
      repository: "nautilus-logbook",
      slug: "new-change",
    });
    assert.deepEqual(result, {
      exitCode: 0,
      key: "NLO",
      next: "NLO-0002",
      volume: "private",
      path: "nautilus-logbook/NLO-0002-new-change",
    });
  });

  test("checks the repository ID and slug before the key", async () => {
    const store = sampleStore();
    await assert.rejects(
      next(oneVolume(store), { key: "nlo", repository: "Bad_Repo", slug: "x" }),
      failure("invalid repository ID: Bad_Repo (expected lowercase kebab-case)"),
    );
    await assert.rejects(
      next(oneVolume(store), { key: "nlo", repository: "nautilus-logbook", slug: "Bad Slug" }),
      failure("invalid slug: Bad Slug (expected lowercase kebab-case)"),
    );
    for (const key of ["nlo", "NB"]) {
      await assert.rejects(next(oneVolume(store), { key }), failure(`invalid repository key: ${key} (expected <KEY>)`));
    }
  });
});

describe("check", () => {
  test("passes a valid Logbook", async () => {
    assert.deepEqual(await check(oneVolume(sampleStore(), new FakeGit())), {
      exitCode: 0,
      ok: true,
      errors: [],
      warnings: [],
    });
  });

  test("warns without changes/", async () => {
    const store = sampleStore();
    store.changesExists = false;
    const result = await check(oneVolume(store));
    assert.equal(result.exitCode, 0);
    assert.deepEqual(result.errors, []);
    assert.match(result.warnings[0], /volume 'private' is not available/);
  });

  test("warns when changes/ is not a Git repository", async () => {
    const store = sampleStore();
    store.changesIsGitRepository = false;
    const result = await check(oneVolume(store));
    assert.equal(result.exitCode, 0);
    assert.match(result.warnings[0], /volume 'private' is not a Git repository/);
  });

  test("reports a document that cannot be read", async () => {
    const store = sampleStore().setReadError("nautilus-bridge", "NBR-0003-after-gap", "plan", "TypeError: bad bytes");
    const result = await check(oneVolume(store));
    assert.equal(result.exitCode, 3);
    assert.equal(result.ok, false);
    assert.deepEqual(result.errors, [
      "volume 'private': cannot read nautilus-bridge/NBR-0003-after-gap/plan.md: TypeError: bad bytes",
    ]);
  });

  test("reports a change folder that cannot be read", async () => {
    const store = sampleStore().setFolderError("nautilus-bridge", "NBR-0003-after-gap", "Error: EACCES");
    const result = await check(oneVolume(store));
    assert.deepEqual(result.errors, [
      "volume 'private': cannot read nautilus-bridge/NBR-0003-after-gap: Error: EACCES",
    ]);
  });

  test("reports an extra file and a document that is not a file", async () => {
    const store = sampleStore()
      .addEntry("nautilus-bridge", "NBR-0003-after-gap", "notes.txt")
      .addEntry("nautilus-bridge", "NBR-0003-after-gap", "tasks.md", false);
    const result = await check(oneVolume(store));
    assert.deepEqual(result.errors, [
      "volume 'private': unexpected entry in nautilus-bridge/NBR-0003-after-gap: notes.txt",
      "volume 'private': document path is not a file: nautilus-bridge/NBR-0003-after-gap/tasks.md",
    ]);
  });

  test("reports change folders in the old layout", async () => {
    const store = sampleStore().addRootFolder("archive", ["NBR-0009-old", "notes"]);
    const result = await check(oneVolume(store));
    assert.deepEqual(result.errors, [
      "change folder outside volumes: archive/NBR-0009-old; move it into a registered volume",
    ]);
  });

  test("reports a missing Logbook root", async () => {
    const store = sampleStore();
    store.rootExists = false;
    assert.deepEqual(await check(oneVolume(store)), {
      exitCode: 3,
      ok: false,
      errors: ["Logbook root not found: /logbook"],
      warnings: [],
    });
  });

  test("fails when the Logbook root cannot be read", async () => {
    const store = sampleStore();
    store.rootFolders = { error: "EACCES: permission denied" };
    await assert.rejects(check(oneVolume(store)), new Error("EACCES: permission denied"));
  });
});

describe("prerequisites, queue, unqueue, and release", () => {
  const REPO = "nautilus-logbook";
  const FOLDER = "NLO-0002-example";
  const SPEC = `${REPO}/${FOLDER}/spec.md`;
  const DATES = { plan: "status: approved\napproved: 2026-11-01", tasks: "status: approved\napproved: 2026-11-02" };

  function setup(spec: string): { store: MemoryStore; git: FakeGit; ports: VolumePorts } {
    const store = new MemoryStore().addChange(REPO, "NLO-0001-other").addChange(REPO, FOLDER, { spec, ...DATES });
    const git = new FakeGit();
    return { store, git, ports: oneVolume(store, git) };
  }

  const approvedSpec = (extra = "") => `status: approved\napproved: 2026-11-01${extra}`;

  test("prerequisites resets an approved, queued change in one commit, and the same list makes none", async () => {
    const { store, git, ports } = setup(approvedSpec("\nqueued: yes"));
    const result = await prerequisites(ports, DEFAULT_SYNC_SETTING, {
      changeId: "NLO-0002",
      prerequisites: ["NLO-0001"],
    });
    assert.deepEqual(result.statuses, { spec: "draft", plan: "draft", tasks: "draft" });
    assert.equal(store.text(SPEC), documentText("status: draft\nprerequisites: NLO-0001"));
    assert.deepEqual(
      git.commits.map((commit) => commit.message),
      ["📝 docs(logbook): set NLO-0002 prerequisites"],
    );
    assert.equal(
      (await prerequisites(ports, DEFAULT_SYNC_SETTING, { changeId: "NLO-0002", prerequisites: ["NLO-0001"] })).commit,
      null,
    );
    await prerequisites(ports, DEFAULT_SYNC_SETTING, { changeId: "NLO-0002", prerequisites: [] });
    assert.equal(store.text(SPEC), documentText("status: draft"));
    assert.equal(git.commits.length, 2);
  });

  test("prerequisites refuses a done change, an unknown ID, and a cycle, and writes nothing", async () => {
    const done = setup("status: done\napproved: 2026-11-01");
    await assert.rejects(
      prerequisites(done.ports, DEFAULT_SYNC_SETTING, { changeId: "NLO-0002", prerequisites: ["NLO-0001"] }),
      failure("cannot set the prerequisites of NLO-0002: it is done"),
    );
    assert.deepEqual(done.store.written, []);
    assert.deepEqual(done.git.commits, []);

    const { store, git, ports } = setup("status: draft");
    store.setDocument(REPO, "NLO-0001-other", "spec", documentText("status: draft\nprerequisites: NLO-0002"));
    const before = store.text(SPEC);
    for (const [ids, error] of [
      [["NLO-9999"], /prerequisite 'NLO-9999' is not a change in the Logbook/],
      [["NLO-0001"], /prerequisites form a cycle: NLO-0001 -> NLO-0002 -> NLO-0001/],
      [["nlo-1"], /prerequisite 'nlo-1' is not a change ID/],
    ] as const) {
      await assert.rejects(
        prerequisites(ports, DEFAULT_SYNC_SETTING, { changeId: "NLO-0002", prerequisites: [...ids] }),
        error,
      );
    }
    assert.equal(store.text(SPEC), before);
    assert.deepEqual(git.commits, []);
  });

  test("queue and unqueue keep every status and date and commit once each", async () => {
    const { store, git, ports } = setup(approvedSpec());
    const queued = await queue(ports, DEFAULT_SYNC_SETTING, "NLO-0002", "laptop-1");
    assert.deepEqual(queued.statuses, { spec: "approved", plan: "approved", tasks: "approved" });
    assert.equal(store.text(SPEC), documentText(approvedSpec("\nqueued: yes\ntarget-machine: laptop-1")));
    assert.equal((await queue(ports, DEFAULT_SYNC_SETTING, "NLO-0002", "laptop-1")).commit, null);
    await queue(ports, DEFAULT_SYNC_SETTING, "NLO-0002");
    assert.equal(store.text(SPEC), documentText(approvedSpec("\nqueued: yes")));
    assert.equal((await queue(ports, DEFAULT_SYNC_SETTING, "NLO-0002")).commit, null);
    await unqueue(ports, DEFAULT_SYNC_SETTING, "NLO-0002");
    assert.equal(store.text(SPEC), documentText(approvedSpec()));
    assert.equal((await unqueue(ports, DEFAULT_SYNC_SETTING, "NLO-0002")).commit, null);
    assert.deepEqual(
      git.commits.map((commit) => commit.message),
      [
        "🔧 chore(logbook): queue NLO-0002 for laptop-1",
        "🔧 chore(logbook): queue NLO-0002",
        "🔧 chore(logbook): unqueue NLO-0002",
      ],
    );
  });

  test("queue refuses a draft task list and unqueue a claimed change, and both write nothing", async () => {
    const draft = setup(approvedSpec());
    draft.store.setDocument(REPO, FOLDER, "tasks", documentText("status: draft"));
    await assert.rejects(
      queue(draft.ports, DEFAULT_SYNC_SETTING, "NLO-0002"),
      failure("cannot queue NLO-0002: tasks must be approved"),
    );
    const claimed = setup(approvedSpec("\nqueued: yes\nclaimed-by: laptop-1"));
    await assert.rejects(
      unqueue(claimed.ports, DEFAULT_SYNC_SETTING, "NLO-0002"),
      failure("cannot unqueue NLO-0002: it is claimed by laptop-1"),
    );
    for (const { store, git } of [draft, claimed]) {
      assert.deepEqual(store.written, []);
      assert.deepEqual(git.commits, []);
    }
  });

  test("release removes the claim, keeps the remote, branch, and dates, and refuses an unclaimed change", async () => {
    const fields = "\nremote: https://example.com/x.git\nbranch: feat/x";
    const { store, git, ports } = setup(approvedSpec(`\nclaimed-by: laptop-1${fields}`));
    await release(ports, DEFAULT_SYNC_SETTING, "NLO-0002");
    assert.equal(store.text(SPEC), documentText(approvedSpec(fields)));
    assert.deepEqual(
      git.commits.map((commit) => commit.message),
      ["🔧 chore(logbook): release NLO-0002 claim"],
    );
    await assert.rejects(
      release(ports, DEFAULT_SYNC_SETTING, "NLO-0002"),
      failure("cannot release NLO-0002: it is not claimed"),
    );
    assert.equal(git.commits.length, 1);
  });
});

describe("write and abandon on a finished change", () => {
  const REPO = "nautilus-logbook";
  const FOLDER = "NLO-0002-example";
  const SPEC = `${REPO}/${FOLDER}/spec.md`;
  const DONE = "status: done\napproved: 2026-11-01\nremote: https://example.com/x.git\nbranch: feat/x";
  const ABANDONED = "status: abandoned\nreason: Not needed";

  function setup(spec: string): { store: MemoryStore; git: FakeGit; ports: VolumePorts } {
    const store = new MemoryStore().addChange(REPO, FOLDER, {
      spec,
      plan: "status: approved\napproved: 2026-11-01",
      tasks: "status: approved\napproved: 2026-11-02",
    });
    const git = new FakeGit();
    return { store, git, ports: oneVolume(store, git) };
  }

  /** Asserts that the error is a `refused` error with exit code 3 and the message. */
  const refusedWith = (message: string) => (error: unknown) => {
    assert.ok(error instanceof LogbookError);
    assert.equal(error.code, "refused");
    assert.equal(exitCodeOf(error.code), 3);
    assert.equal(error.message, message);
    return true;
  };

  test("write without --fix refuses a done or abandoned change and makes no commit", async () => {
    for (const [spec, status] of [
      [DONE, "done"],
      [ABANDONED, "abandoned"],
    ] as const) {
      const { store, git, ports } = setup(spec);
      await assert.rejects(
        writeDocument(ports, DEFAULT_SYNC_SETTING, { changeId: "NLO-0002", document: "spec", body: "# New\n" }),
        refusedWith(`cannot write to NLO-0002: it is ${status}`),
      );
      assert.equal(store.text(SPEC), documentText(spec));
      assert.deepEqual(store.written, []);
      assert.deepEqual(git.commits, []);
    }
  });

  test("write --fix on a done change commits the new body and keeps every field", async () => {
    const { store, git, ports } = setup(DONE);
    const result = await writeDocument(ports, DEFAULT_SYNC_SETTING, {
      changeId: "NLO-0002",
      document: "spec",
      body: "# Fixed\n",
      fix: "typo",
    });
    assert.equal(result.statuses.spec, "done");
    assert.equal(store.text(SPEC), `---\n${DONE}\n---\n\n# Fixed\n`);
    assert.equal(git.commits.length, 1);
  });

  describe("task list warnings", () => {
    const TASKS = `${REPO}/${FOLDER}/tasks.md`;
    const APPROVED_SPEC = "status: approved\napproved: 2026-11-01";
    const LONG = `- [ ] **T1 — Outcome.**\n  - Covers: ${"x".repeat(800)}\n`;

    test("a warning write keeps the usual result, and spec and plan writes have none", async () => {
      const { store, git, ports } = setup(APPROVED_SPEC);
      const result = await writeDocument(ports, DEFAULT_SYNC_SETTING, {
        changeId: "NLO-0002",
        document: "tasks",
        body: LONG,
      });
      assert.deepEqual(result.warnings.length, 1);
      assert.match(result.warnings[0], /^tasks\.md: T1 has \d+ characters, over the limit of 800$/);
      assert.deepEqual(result.statuses, { spec: "draft", plan: "draft", tasks: "draft" });
      assert.equal(git.commits.length, 1);
      assert.match(store.text(TASKS) ?? "", /x{800}/);
      const spec = await writeDocument(ports, DEFAULT_SYNC_SETTING, {
        changeId: "NLO-0002",
        document: "spec",
        body: "# Spec\n",
      });
      assert.deepEqual(spec.warnings, []);
    });

    test("with --fix the warning does not change the approval", async () => {
      const { store, ports } = setup(APPROVED_SPEC);
      const result = await writeDocument(ports, DEFAULT_SYNC_SETTING, {
        changeId: "NLO-0002",
        document: "tasks",
        body: LONG,
        fix: "trim",
      });
      assert.equal(result.warnings.length, 1);
      assert.deepEqual(result.statuses, { spec: "approved", plan: "approved", tasks: "approved" });
      assert.match(store.text(TASKS) ?? "", /approved: 2026-11-02/);
    });

    test("a clean task list has no warnings", async () => {
      const { ports } = setup(APPROVED_SPEC);
      const result = await writeDocument(ports, DEFAULT_SYNC_SETTING, {
        changeId: "NLO-0002",
        document: "tasks",
        body: "- [ ] **T1 — Short.**\n",
      });
      assert.deepEqual(result.warnings, []);
    });
  });

  test("abandon refuses a done or abandoned change and makes no commit", async () => {
    for (const [spec, status] of [
      [DONE, "done"],
      [ABANDONED, "abandoned"],
    ] as const) {
      const { store, git, ports } = setup(spec);
      await assert.rejects(
        abandon(ports, DEFAULT_SYNC_SETTING, { changeId: "NLO-0002", reason: "Not needed" }),
        refusedWith(`cannot abandon NLO-0002: it is ${status}`),
      );
      assert.equal(store.text(SPEC), documentText(spec));
      assert.deepEqual(store.written, []);
      assert.deepEqual(git.commits, []);
    }
  });

  test("abandon clears the queue, target machine, and claim in one commit", async () => {
    const fields = "\nremote: https://example.com/x.git\nbranch: feat/x";
    const { store, git, ports } = setup(
      `status: approved\napproved: 2026-11-01${fields}\nqueued: yes\ntarget-machine: laptop-1\nclaimed-by: laptop-2`,
    );
    const result = await abandon(ports, DEFAULT_SYNC_SETTING, { changeId: "NLO-0002", reason: "Not needed" });
    assert.equal(result.statuses.spec, "abandoned");
    assert.equal(store.text(SPEC), documentText(`status: abandoned${fields}\nreason: Not needed`));
    assert.deepEqual(
      git.commits.map((commit) => commit.message),
      ["🚫 chore(logbook): abandon NLO-0002"],
    );
  });
});

describe("record", () => {
  const REPO = "nautilus-logbook";
  const FOLDER = "NLO-0002-example";
  const SPEC = `${REPO}/${FOLDER}/spec.md`;
  const APPROVED_SPEC = "status: approved\napproved: 2026-11-01";
  const TASKS = "status: approved\napproved: 2026-11-02";

  function setup(spec = APPROVED_SPEC): { store: MemoryStore; git: FakeGit; ports: VolumePorts } {
    const store = new MemoryStore().addChange(REPO, FOLDER, {
      spec,
      plan: "status: approved\napproved: 2026-11-01",
      tasks: TASKS,
    });
    const git = new FakeGit();
    return { store, git, ports: oneVolume(store, git) };
  }

  const messages = (git: FakeGit) => git.commits.map((commit) => commit.message);

  test("records the harness type with the branch message, keeps the approval, and the same value makes no commit", async () => {
    const { store, git, ports } = setup();
    const result = await record(ports, DEFAULT_SYNC_SETTING, {
      changeId: "NLO-0002",
      values: { "harness-type": "pi" },
    });
    assert.deepEqual(result.statuses, { spec: "approved", plan: "approved", tasks: "approved" });
    assert.equal(store.text(SPEC), documentText(`${APPROVED_SPEC}\nharness-type: pi`));
    assert.deepEqual(messages(git), ["🔗 chore(logbook): record NLO-0002 branch"]);
    assert.equal(
      (await record(ports, DEFAULT_SYNC_SETTING, { changeId: "NLO-0002", values: { "harness-type": "pi" } })).commit,
      null,
    );
    assert.equal(git.commits.length, 1);
  });

  test("records a branch and a harness type without a remote in one commit", async () => {
    const { store, git, ports } = setup();
    await record(ports, DEFAULT_SYNC_SETTING, {
      changeId: "NLO-0002",
      values: { branch: "feat/x", "harness-type": "pi" },
    });
    assert.equal(store.text(SPEC), documentText(`${APPROVED_SPEC}\nbranch: feat/x\nharness-type: pi`));
    assert.deepEqual(messages(git), ["🔗 chore(logbook): record NLO-0002 branch"]);
  });

  test("sets and clears each new field on its own and keeps approvals", async () => {
    const { store, git, ports } = setup();
    const model = await record(ports, DEFAULT_SYNC_SETTING, {
      changeId: "NLO-0002",
      values: { "harness-model": "opus" },
    });
    assert.deepEqual(model.statuses, { spec: "approved", plan: "approved", tasks: "approved" });
    assert.equal(store.text(SPEC), documentText(`${APPROVED_SPEC}\nharness-model: opus`));
    await record(ports, DEFAULT_SYNC_SETTING, { changeId: "NLO-0002", values: { "harness-model": "none" } });
    assert.equal(store.text(SPEC), documentText(APPROVED_SPEC));

    await record(ports, DEFAULT_SYNC_SETTING, { changeId: "NLO-0002", values: { "review-request": "yes" } });
    assert.equal(store.text(SPEC), documentText(`${APPROVED_SPEC}\nreview-request: yes`));
    const review = await record(ports, DEFAULT_SYNC_SETTING, {
      changeId: "NLO-0002",
      values: { "review-request": "no" },
    });
    assert.deepEqual(review.statuses, { spec: "approved", plan: "approved", tasks: "approved" });
    assert.equal(store.text(SPEC), documentText(APPROVED_SPEC));
    assert.equal(git.commits.length, 4);
  });

  test("refuses invalid model and review request values without writes", async () => {
    for (const model of ["a b", "", `a${"b".repeat(100)}`]) {
      const { store, git, ports } = setup();
      await assert.rejects(
        record(ports, DEFAULT_SYNC_SETTING, { changeId: "NLO-0002", values: { "harness-model": model } }),
        /harness-model/,
      );
      assert.equal(store.text(SPEC), documentText(APPROVED_SPEC));
      assert.deepEqual(store.written, []);
      assert.deepEqual(git.commits, []);
    }
    const { store, git, ports } = setup();
    await assert.rejects(
      record(ports, DEFAULT_SYNC_SETTING, { changeId: "NLO-0002", values: { "review-request": "maybe" } }),
      /review-request/,
    );
    assert.equal(store.text(SPEC), documentText(APPROVED_SPEC));
    assert.deepEqual(store.written, []);
    assert.deepEqual(git.commits, []);
  });

  test("refuses an invalid harness type and changes nothing", async () => {
    const { store, git, ports } = setup();
    await assert.rejects(
      record(ports, DEFAULT_SYNC_SETTING, { changeId: "NLO-0002", values: { "harness-type": "Pi" } }),
      failure("harness-type must be a lowercase name (a-z, 0-9, -), at most 32 characters: Pi"),
    );
    assert.equal(store.text(SPEC), documentText(APPROVED_SPEC));
    assert.deepEqual(store.written, []);
    assert.deepEqual(git.commits, []);
  });

  test("refuses a remote without a branch through the check", async () => {
    const { store, git, ports } = setup();
    await assert.rejects(
      record(ports, DEFAULT_SYNC_SETTING, { changeId: "NLO-0002", values: { remote: "https://example.com/x.git" } }),
      /remote requires branch/,
    );
    assert.equal(store.text(SPEC), documentText(APPROVED_SPEC));
    assert.deepEqual(git.commits, []);
  });

  test("records the harness type on a done change and keeps it done", async () => {
    const done = "status: done\napproved: 2026-11-01";
    const { store, ports } = setup(done);
    const result = await record(ports, DEFAULT_SYNC_SETTING, {
      changeId: "NLO-0002",
      values: { "harness-type": "claude" },
    });
    assert.equal(result.statuses.spec, "done");
    assert.equal(store.text(SPEC), documentText(`${done}\nharness-type: claude`));
  });

  test("sets, replaces, and removes the ticket and keeps every approval", async () => {
    const { store, git, ports } = setup();
    const statuses = { spec: "approved", plan: "approved", tasks: "approved" };
    const set = await record(ports, DEFAULT_SYNC_SETTING, { changeId: "NLO-0002", values: { ticket: "ABC-12" } });
    assert.deepEqual(set.statuses, statuses);
    assert.equal(store.text(SPEC), documentText(`${APPROVED_SPEC}\nticket: ABC-12`));
    const replaced = await record(ports, DEFAULT_SYNC_SETTING, { changeId: "NLO-0002", values: { ticket: "ABC-34" } });
    assert.deepEqual(replaced.statuses, statuses);
    assert.equal(store.text(SPEC), documentText(`${APPROVED_SPEC}\nticket: ABC-34`));
    const removed = await record(ports, DEFAULT_SYNC_SETTING, { changeId: "NLO-0002", values: { ticket: "none" } });
    assert.deepEqual(removed.statuses, statuses);
    assert.equal(store.text(SPEC), documentText(APPROVED_SPEC));
    assert.match(store.text(`${REPO}/${FOLDER}/tasks.md`) ?? "", /approved: 2026-11-02/);
    assert.deepEqual(messages(git), [
      "🔗 chore(logbook): record ticket ABC-12 for NLO-0002",
      "🔗 chore(logbook): record ticket ABC-34 for NLO-0002",
      "🔗 chore(logbook): remove ticket from NLO-0002",
    ]);
    const again = await record(ports, DEFAULT_SYNC_SETTING, { changeId: "NLO-0002", values: { ticket: "none" } });
    assert.equal(again.commit, null);
    assert.equal(git.commits.length, 3);
  });

  test("names the ticket beside the branch when both change in one call", async () => {
    const { store, git, ports } = setup();
    await record(ports, DEFAULT_SYNC_SETTING, {
      changeId: "NLO-0002",
      values: { ticket: "ABC-12", branch: "feat/ABC-12" },
    });
    assert.equal(store.text(SPEC), documentText(`${APPROVED_SPEC}\nticket: ABC-12\nbranch: feat/ABC-12`));
    assert.deepEqual(messages(git), ["🔗 chore(logbook): record NLO-0002 branch and ticket ABC-12"]);
  });

  test("refuses a malformed ticket and changes nothing", async () => {
    for (const ticket of ["abc-1", "ABC"]) {
      const { store, git, ports } = setup(`${APPROVED_SPEC}\nticket: ABC-12`);
      await assert.rejects(
        record(ports, DEFAULT_SYNC_SETTING, { changeId: "NLO-0002", values: { ticket } }),
        failure("ticket must look like ABC-123"),
      );
      assert.equal(store.text(SPEC), documentText(`${APPROVED_SPEC}\nticket: ABC-12`));
      assert.deepEqual(store.written, []);
      assert.deepEqual(git.commits, []);
    }
  });

  test("refuses a ticket on a claimed change before any write, also with --branch", async () => {
    const claimed = `${APPROVED_SPEC}\nticket: ABC-12\nbranch: feat/ABC-12\nclaimed-by: m1`;
    for (const values of [{ ticket: "ABC-34" }, { ticket: "ABC-34", branch: "feat/ABC-34" }, { ticket: "none" }]) {
      const { store, git, ports } = setup(claimed);
      await assert.rejects(
        record(ports, DEFAULT_SYNC_SETTING, { changeId: "NLO-0002", values }),
        failure("cannot change the ticket of NLO-0002: it is claimed by m1", "refused"),
      );
      assert.equal(store.text(SPEC), documentText(claimed));
      assert.deepEqual(store.written, []);
      assert.deepEqual(git.commits, []);
    }
  });

  test("records a branch on a claimed change without --ticket as before", async () => {
    const claimed = `${APPROVED_SPEC}\nclaimed-by: m1`;
    const { store, git, ports } = setup(claimed);
    await record(ports, DEFAULT_SYNC_SETTING, { changeId: "NLO-0002", values: { branch: "feat/x" } });
    assert.equal(store.text(SPEC), documentText(`${claimed}\nbranch: feat/x`));
    assert.equal(git.commits.length, 1);
  });

  test("uses the merge request message when a merge request changes with the harness type", async () => {
    const { git, ports } = setup(`${APPROVED_SPEC}\nremote: https://example.com/x.git\nbranch: feat/x`);
    await record(ports, DEFAULT_SYNC_SETTING, {
      changeId: "NLO-0002",
      values: {
        "harness-type": "pi",
        "merge-request": "https://example.com/x/pull/1",
        "merge-request-status": "draft",
      },
    });
    assert.deepEqual(messages(git), ["🔗 chore(logbook): record NLO-0002 merge request"]);
  });
});

describe("key add", () => {
  test("records an open range from 1 for a new repository and commits it", async () => {
    const store = new MemoryStore();
    const git = new FakeGit();
    const result = await addKey(oneVolume(store, git), DEFAULT_SYNC_SETTING, { key: "ABC", repository: "demo" });
    assert.deepEqual(result.record, { key: "ABC", ranges: [{ key: "ABC", first: 1 }] });
    assert.equal(result.volume, "private");
    assert.equal(store.keyRecordText("demo"), 'key = "ABC"\n\n[[ranges]]\nkey = "ABC"\nfirst = 1\n');
    assert.deepEqual(
      git.commits.map((commit) => commit.message),
      ["🔧 chore(logbook): record key ABC for demo"],
    );
  });

  test("starts the range at the lowest change number and refuses another key", async () => {
    const store = new MemoryStore().addChange("legacy", "XYZ-0003-three").addChange("legacy", "XYZ-0007-seven");
    const git = new FakeGit();
    await assert.rejects(
      addKey(oneVolume(store, git), DEFAULT_SYNC_SETTING, { key: "QQQ", repository: "legacy" }),
      failure("the change folders of repository 'legacy' use key 'XYZ'; record that key", "refused"),
    );
    assert.deepEqual(git.commits, []);
    const result = await addKey(oneVolume(store, git), DEFAULT_SYNC_SETTING, { key: "XYZ", repository: "legacy" });
    assert.deepEqual(result.record, { key: "XYZ", ranges: [{ key: "XYZ", first: 3 }] });
  });

  test("refuses a held key, an existing record, and an invalid key, and commits nothing", async () => {
    const store = new MemoryStore().setKeyRecord("demo", "ABC");
    const git = new FakeGit();
    const ports = oneVolume(store, git);
    await assert.rejects(
      addKey(ports, DEFAULT_SYNC_SETTING, { key: "ABC", repository: "other" }),
      failure("repository key 'ABC' is already held by private:demo", "refused"),
    );
    await assert.rejects(
      addKey(ports, DEFAULT_SYNC_SETTING, { key: "ABD", repository: "demo" }),
      failure(
        "repository 'demo' already has a key record with key 'ABC'; change its key with: logbook key change <KEY> --repo demo",
        "refused",
      ),
    );
    await assert.rejects(
      addKey(ports, DEFAULT_SYNC_SETTING, { key: "AB", repository: "other" }),
      failure("invalid repository key: AB (expected <KEY>)", "refused"),
    );
    assert.deepEqual(git.commits, []);
    assert.equal(store.keyRecordText("other"), null);
  });
});
