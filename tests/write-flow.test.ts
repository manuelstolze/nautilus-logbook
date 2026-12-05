import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DEFAULT_SYNC_SETTING } from "../src/commands/sync.ts";
import { runVolumeWrite, runWrite, type WritePlan } from "../src/commands/write-flow.ts";
import { renderKeyRecord } from "../src/domain/key-record.ts";
import { keyRecordMessage } from "../src/domain/messages.ts";
import { LogbookError } from "../src/domain/errors.ts";
import { failure } from "./helpers/errors.ts";
import type { Snapshot } from "../src/domain/snapshot.ts";
import { FakeGit } from "./fakes/fake-git.ts";
import { documentText, MemoryStore } from "./fakes/memory-store.ts";
import { oneVolume } from "./fakes/volume-ports.ts";

// The shared write flow through the in-memory store and the fake Git port.

const SPEC = "nautilus-logbook/NLO-0001-example/spec.md";
const ORIGINAL = documentText("status: draft");

function setup(): { store: MemoryStore; git: FakeGit } {
  const store = new MemoryStore().addChange("nautilus-logbook", "NLO-0001-example");
  const git = new FakeGit();
  return { store, git };
}

function writeSpec(text: string): (snapshot: Snapshot) => WritePlan {
  return () => ({
    changeId: "NLO-0001",
    files: [{ path: SPEC, text }],
    message: "📝 docs(logbook): draft NLO-0001 spec",
  });
}

const NEW_TEXT = "---\nstatus: draft\n---\n\n# New\n";

describe("write flow", () => {
  test("takes the lock, pulls, checks for edits, writes, commits, pushes, and releases the lock", async () => {
    const { store, git } = setup();
    const result = await runWrite(oneVolume(store, git), DEFAULT_SYNC_SETTING, writeSpec(NEW_TEXT));
    assert.deepEqual(git.calls, [
      "isRepository",
      "lock 10",
      "upstream",
      "fetchRemote",
      "pullFastForward",
      "isDirty",
      "commit",
      "push",
      "release",
    ]);
    assert.equal(store.text(SPEC), NEW_TEXT);
    assert.deepEqual(git.commits, [
      { id: "commit-1", paths: [SPEC], message: "📝 docs(logbook): draft NLO-0001 spec" },
    ]);
    assert.deepEqual(git.remote, ["base", "commit-1"]);
    assert.deepEqual(result, {
      exitCode: 0,
      changeId: "NLO-0001",
      volume: "private",
      documents: ["spec"],
      statuses: { spec: "draft", plan: "draft" },
      commit: "commit-1",
      sync: { pulled: false, pushed: true, warnings: [] },
      warnings: [],
    });
  });

  test("makes no commit for identical text", async () => {
    const { store, git } = setup();
    const result = await runWrite(oneVolume(store, git), DEFAULT_SYNC_SETTING, writeSpec(ORIGINAL));
    assert.equal(result.commit, null);
    assert.deepEqual(result.documents, []);
    assert.deepEqual(git.commits, []);
    assert.deepEqual(store.written, []);
  });

  test("refuses a document with uncommitted edits and writes nothing", async () => {
    const { store, git } = setup();
    git.dirty.add(SPEC);
    await assert.rejects(
      runWrite(oneVolume(store, git), DEFAULT_SYNC_SETTING, writeSpec(NEW_TEXT)),
      failure(`uncommitted edits in private:${SPEC}; commit or discard them first`),
    );
    assert.equal(store.text(SPEC), ORIGINAL);
    assert.deepEqual(git.commits, []);
    assert.equal(git.held, false);
  });

  test("restores the files byte for byte and makes no commit when the check fails", async () => {
    const { store, git } = setup();
    const invalid = "---\nstatus: finished\n---\n\n# New\n";
    await assert.rejects(runWrite(oneVolume(store, git), DEFAULT_SYNC_SETTING, writeSpec(invalid)), (error: Error) => {
      assert.ok(error instanceof LogbookError);
      assert.equal(error.code, "invalid-document");
      assert.match(String((error.details.errors as string[])[0]), /spec\.md: invalid or missing status/);
      assert.match(
        error.message,
        /^logbook check fails after the write in volume 'private'; nothing was changed:\nvolume 'private': .*spec\.md: invalid or missing status/,
      );
      return true;
    });
    assert.equal(store.text(SPEC), ORIGINAL);
    assert.deepEqual(git.commits, []);
    assert.deepEqual(git.remote, ["base"]);
    assert.equal(git.held, false);
  });

  test("removes created files when the check fails", async () => {
    const { store, git } = setup();
    const created = "nautilus-logbook/NLO-0002-other/spec.md";
    const plan = () => ({ changeId: "NLO-0002", files: [{ path: created, text: NEW_TEXT }], message: "m" });
    await assert.rejects(runWrite(oneVolume(store, git), DEFAULT_SYNC_SETTING, plan), /missing required document/);
    assert.equal(store.text(created), null);
    const snapshot = await store.load();
    assert.deepEqual(
      snapshot.repositories[0].changes.map((change) => change.name),
      ["NLO-0001-example"],
    );
  });

  test("ignores check errors that were there before the write", async () => {
    const { store, git } = setup();
    store.addChange("nautilus-logbook", "NLO-0009-broken", { spec: "status: finished", plan: "status: draft" });
    const result = await runWrite(oneVolume(store, git), DEFAULT_SYNC_SETTING, writeSpec(NEW_TEXT));
    assert.equal(result.commit, "commit-1");
  });

  test("fails after the lock timeout with a message that names the lock", async () => {
    const { store, git } = setup();
    git.lockHeld = true;
    await assert.rejects(
      runWrite(oneVolume(store, git), DEFAULT_SYNC_SETTING, writeSpec(NEW_TEXT)),
      failure("another logbook command holds the lock for volume 'private'; waited 10 seconds"),
    );
    assert.equal(store.text(SPEC), ORIGINAL);
  });

  test("stops with the setup hint without a Git repository", async () => {
    const { store, git } = setup();
    git.repository = false;
    await assert.rejects(
      runWrite(oneVolume(store, git), DEFAULT_SYNC_SETTING, writeSpec(NEW_TEXT)),
      failure("volume 'private' is not a Git repository"),
    );
    assert.deepEqual(git.calls, ["isRepository"]);
  });

  test("releases the lock when the edit fails", async () => {
    const { store, git } = setup();
    const failing = () => {
      throw failure("invalid request");
    };
    await assert.rejects(runWrite(oneVolume(store, git), DEFAULT_SYNC_SETTING, failing), failure("invalid request"));
    assert.equal(git.held, false);
    assert.equal(git.calls.at(-1), "release");
  });
});

describe("key record writes", () => {
  const RECORD = renderKeyRecord({ key: "ABC", ranges: [{ key: "ABC", first: 1 }] });
  const keyPlan = (text: string) => () => ({
    files: [{ path: "demo/repository.toml", text }],
    message: keyRecordMessage("ABC", "demo"),
  });

  test("commits and pushes a key record without a change ID", async () => {
    const { store, git } = setup();
    store.setKeyRecord("nautilus-logbook", "NLO");
    const result = await runVolumeWrite(oneVolume(store, git), DEFAULT_SYNC_SETTING, keyPlan(RECORD), {
      volume: "private",
    });
    assert.equal(store.keyRecordText("demo"), RECORD);
    assert.deepEqual(git.commits, [
      { id: "commit-1", paths: ["demo/repository.toml"], message: "🔧 chore(logbook): record key ABC for demo" },
    ]);
    assert.deepEqual(git.remote, ["base", "commit-1"]);
    assert.equal(result.commit, "commit-1");
    assert.deepEqual(result.paths, ["demo/repository.toml"]);
    assert.deepEqual(result.after.repositories.find((repository) => repository.name === "demo")?.keyRecord, {
      key: "ABC",
      ranges: [{ key: "ABC", first: 1 }],
    });
    assert.equal(git.held, false);
  });

  test("removes the key record and its folder and makes no commit when the check fails", async () => {
    const { store, git } = setup();
    store.setKeyRecord("nautilus-logbook", "ABC");
    await assert.rejects(
      runVolumeWrite(oneVolume(store, git), DEFAULT_SYNC_SETTING, keyPlan(RECORD), { volume: "private" }),
      /key 'ABC' has overlapping key ranges in more than one repository: private:demo, private:nautilus-logbook/,
    );
    assert.equal(store.keyRecordText("demo"), null);
    assert.deepEqual(
      (await store.load()).repositories.map((repository) => repository.name),
      ["nautilus-logbook"],
    );
    assert.deepEqual(git.commits, []);
    assert.deepEqual(git.remote, ["base"]);
  });
});
