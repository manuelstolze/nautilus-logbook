import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { check } from "../src/commands/check.ts";
import { list } from "../src/commands/list.ts";
import { next } from "../src/commands/next.ts";
import { show } from "../src/commands/show.ts";
import { CommandError } from "../src/domain/change.ts";
import { MemoryStore } from "./fakes/memory-store.ts";

// The use cases through the in-memory change store, without temporary folders.

const APPROVED = { spec: "status: approved\napproved: 2026-11-01", plan: "status: approved\napproved: 2026-11-01" };

function sampleStore(): MemoryStore {
  return new MemoryStore()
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
    const result = await list({ store: sampleStore() });
    assert.equal(result.exitCode, 0);
    assert.deepEqual(
      result.records.map((record) => record.id),
      ["NBR-0001", "NBR-0003", "NLO-0001"],
    );
  });

  test("filters by repository and by status", async () => {
    const store = sampleStore();
    const byRepository = await list({ store }, { repository: "nautilus-logbook" });
    assert.deepEqual(byRepository.records.map((record) => record.id), ["NLO-0001"]);
    const byStatus = await list({ store }, { status: "draft" });
    assert.deepEqual(byStatus.records.map((record) => record.id), ["NBR-0003"]);
    const missingTasks = await list({ store }, { repository: "nautilus-bridge", status: "missing" });
    assert.deepEqual(missingTasks.records.map((record) => record.id), ["NBR-0003"]);
  });

  test("skips folders that are not change folders", async () => {
    const store = sampleStore().addChange("nautilus-bridge", "notes");
    const result = await list({ store });
    assert.deepEqual(result.records.map((record) => record.id), ["NBR-0001", "NBR-0003", "NLO-0001"]);
  });

  test("an empty Logbook without changes/ has no changes", async () => {
    const store = sampleStore();
    store.changesExists = false;
    assert.deepEqual(await list({ store }), { exitCode: 0, records: [] });
  });
});

describe("show", () => {
  test("returns the record with document statuses and paths", async () => {
    const result = await show({ store: sampleStore() }, "NLO-0001");
    assert.equal(result.exitCode, 0);
    assert.deepEqual(result.record, {
      id: "NLO-0001",
      key: "NLO",
      ticket: "NLO-7",
      remote: "https://example.com/logbook.git",
      branch: "feat/x",
      merge_request: null,
      merge_request_status: null,
      repository: "nautilus-logbook",
      number: "0001",
      slug: "with-fields",
      path: "changes/nautilus-logbook/NLO-0001-with-fields",
      documents: {
        spec: { status: "approved", path: "changes/nautilus-logbook/NLO-0001-with-fields/spec.md" },
        plan: { status: "approved", path: "changes/nautilus-logbook/NLO-0001-with-fields/plan.md" },
        tasks: { status: "missing", path: "changes/nautilus-logbook/NLO-0001-with-fields/tasks.md" },
      },
    });
  });

  test("reports unreadable and invalid documents as invalid", async () => {
    const store = sampleStore()
      .setReadError("nautilus-bridge", "NBR-0003-after-gap", "spec", "TypeError: bad bytes")
      .setDocument("nautilus-bridge", "NBR-0003-after-gap", "plan", "no frontmatter\n");
    const { record } = await show({ store }, "NBR-0003");
    assert.equal(record.documents.spec.status, "invalid");
    assert.equal(record.documents.plan.status, "invalid");
    assert.equal(record.ticket, null);
  });

  test("rejects an invalid change ID", async () => {
    await assert.rejects(show({ store: sampleStore() }, "NBR-1"), new CommandError("expected <KEY>-<NNNN>"));
  });

  test("rejects an unknown change", async () => {
    await assert.rejects(show({ store: sampleStore() }, "NBR-0002"), new CommandError("change not found: NBR-0002"));
  });

  test("rejects a change ID used twice", async () => {
    const store = sampleStore().addChange("nautilus-charts", "NBR-0001-copy");
    await assert.rejects(
      show({ store }, "NBR-0001"),
      new CommandError(
        "change ID 'NBR-0001' is used by more than one change folder: " +
          "changes/nautilus-bridge/NBR-0001-first-change, changes/nautilus-charts/NBR-0001-copy",
      ),
    );
  });
});

describe("next", () => {
  test("fills the first gap in the numbers", async () => {
    assert.deepEqual(await next({ store: sampleStore() }, { key: "NBR" }), { exitCode: 0, key: "NBR", next: "NBR-0002" });
  });

  test("starts a new key at 0001", async () => {
    assert.deepEqual(await next({ store: sampleStore() }, { key: "NCH" }), { exitCode: 0, key: "NCH", next: "NCH-0001" });
  });

  test("returns the change folder path with a repository and slug", async () => {
    const result = await next({ store: sampleStore() }, { key: "NLO", repository: "nautilus-logbook", slug: "new-change" });
    assert.deepEqual(result, {
      exitCode: 0,
      key: "NLO",
      next: "NLO-0002",
      path: "changes/nautilus-logbook/NLO-0002-new-change",
    });
  });

  test("checks the repository ID and slug before the key", async () => {
    const store = sampleStore();
    await assert.rejects(
      next({ store }, { key: "nlo", repository: "Bad_Repo", slug: "x" }),
      new CommandError("invalid repository ID: Bad_Repo (expected lowercase kebab-case)"),
    );
    await assert.rejects(
      next({ store }, { key: "nlo", repository: "nautilus-logbook", slug: "Bad Slug" }),
      new CommandError("invalid slug: Bad Slug (expected lowercase kebab-case)"),
    );
    await assert.rejects(
      next({ store }, { key: "nlo" }),
      new CommandError("invalid repository key: nlo (expected <KEY>)"),
    );
  });
});

describe("check", () => {
  test("passes a valid Logbook", async () => {
    assert.deepEqual(await check({ store: sampleStore() }), { exitCode: 0, ok: true, errors: [], warnings: [] });
  });

  test("warns without changes/", async () => {
    const store = sampleStore();
    store.changesExists = false;
    const result = await check({ store });
    assert.equal(result.exitCode, 0);
    assert.deepEqual(result.errors, []);
    assert.match(result.warnings[0], /^changes\/ not found; the Logbook has no changes\./);
  });

  test("warns when changes/ is not a Git repository", async () => {
    const store = sampleStore();
    store.changesIsGitRepository = false;
    const result = await check({ store });
    assert.equal(result.exitCode, 0);
    assert.match(result.warnings[0], /^changes\/ is not a Git repository; approvals cannot be committed\./);
  });

  test("reports a document that cannot be read", async () => {
    const store = sampleStore().setReadError("nautilus-bridge", "NBR-0003-after-gap", "plan", "TypeError: bad bytes");
    const result = await check({ store });
    assert.equal(result.exitCode, 1);
    assert.equal(result.ok, false);
    assert.deepEqual(result.errors, ["cannot read changes/nautilus-bridge/NBR-0003-after-gap/plan.md: TypeError: bad bytes"]);
  });

  test("reports a change folder that cannot be read", async () => {
    const store = sampleStore().setFolderError("nautilus-bridge", "NBR-0003-after-gap", "Error: EACCES");
    const result = await check({ store });
    assert.deepEqual(result.errors, ["cannot read changes/nautilus-bridge/NBR-0003-after-gap: Error: EACCES"]);
  });

  test("reports an extra file and a document that is not a file", async () => {
    const store = sampleStore()
      .addEntry("nautilus-bridge", "NBR-0003-after-gap", "notes.txt")
      .addEntry("nautilus-bridge", "NBR-0003-after-gap", "tasks.md", false);
    const result = await check({ store });
    assert.deepEqual(result.errors, [
      "unexpected entry in changes/nautilus-bridge/NBR-0003-after-gap: notes.txt",
      "document path is not a file: changes/nautilus-bridge/NBR-0003-after-gap/tasks.md",
    ]);
  });

  test("reports change folders in the old layout", async () => {
    const store = sampleStore().addRootFolder("archive", ["NBR-0009-old", "notes"]);
    const result = await check({ store });
    assert.deepEqual(result.errors, ["change folder outside changes/: archive/NBR-0009-old; move it to changes/archive/NBR-0009-old"]);
  });

  test("reports a missing Logbook root", async () => {
    const store = sampleStore();
    store.rootExists = false;
    assert.deepEqual(await check({ store }), {
      exitCode: 1,
      ok: false,
      errors: ["Logbook root not found: /logbook"],
      warnings: [],
    });
  });

  test("fails when the Logbook root cannot be read", async () => {
    const store = sampleStore();
    store.rootFolders = { error: "EACCES: permission denied" };
    await assert.rejects(check({ store }), new Error("EACCES: permission denied"));
  });
});
