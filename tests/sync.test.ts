import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { syncBeforeRead } from "../src/commands/read-sync.ts";
import { sync } from "../src/commands/sync-command.ts";
import { DEFAULT_SYNC_SETTING, type SyncSetting } from "../src/commands/sync.ts";
import { runWrite, type WritePlan } from "../src/commands/write-flow.ts";
import { CommandError } from "../src/domain/change.ts";
import { FakeGit } from "./fakes/fake-git.ts";
import { MemoryStore } from "./fakes/memory-store.ts";

// The sync rules through the fake Git port: pull and push around writes,
// one rebase on divergence or a rejected push, and the throttled read pull.

const SPEC = "nautilus-logbook/NLO-0001-example/spec.md";
const NEW_TEXT = "---\nstatus: draft\n---\n\n# New\n";
const OFF: SyncSetting = { type: "off" };

function setup(): { store: MemoryStore; git: FakeGit } {
  return { store: new MemoryStore().addChange("nautilus-logbook", "NLO-0001-example"), git: new FakeGit() };
}

function writeSpec(): WritePlan {
  return { changeId: "NLO-0001", files: [{ path: SPEC, text: NEW_TEXT }], message: "m" };
}

function forcePushes(git: FakeGit): string[] {
  return git.calls.filter((call) => /force/i.test(call));
}

describe("sync on write", () => {
  test("pulls the remote's commits with a fast-forward before writing", async () => {
    const { store, git } = setup();
    git.remote.push("remote-1");
    const result = await runWrite({ store, git }, DEFAULT_SYNC_SETTING, writeSpec);
    assert.deepEqual(git.remote, ["base", "remote-1", "commit-1"]);
    assert.deepEqual(result.sync, { pulled: true, pushed: true, warnings: [] });
    assert.ok(!git.calls.includes("rebaseOntoUpstream"));
  });

  test("rebases a diverged branch once, checks, and pushes both commits", async () => {
    const { store, git } = setup();
    git.local.push("local-1");
    git.remote.push("remote-1");
    await runWrite({ store, git }, DEFAULT_SYNC_SETTING, writeSpec);
    assert.equal(git.calls.filter((call) => call === "rebaseOntoUpstream").length, 1);
    assert.deepEqual(git.remote, ["base", "remote-1", "local-1", "commit-1"]);
    assert.deepEqual(forcePushes(git), []);
  });

  test("rebases a rejected push once, checks, and pushes again", async () => {
    const { store, git } = setup();
    git.rejectPushes = 1;
    const result = await runWrite({ store, git }, DEFAULT_SYNC_SETTING, writeSpec);
    assert.deepEqual(git.calls.filter((call) => call === "push" || call === "rebaseOntoUpstream"), ["push", "rebaseOntoUpstream", "push"]);
    assert.deepEqual(git.remote, ["base", "other-1", "commit-1"]);
    assert.equal(result.commit, "commit-1");
  });

  test("stops when the push is rejected again, keeping the local commit", async () => {
    const { store, git } = setup();
    git.rejectPushes = 2;
    await assert.rejects(
      runWrite({ store, git }, DEFAULT_SYNC_SETTING, writeSpec),
      new CommandError("committed commit-1 in changes/ but did not push it: the remote of changes/ rejected the push again; run logbook sync"),
    );
    assert.equal(git.calls.filter((call) => call === "rebaseOntoUpstream").length, 1);
    assert.equal(git.local.at(-1), "commit-1");
    assert.ok(!git.remote.includes("commit-1"));
  });

  test("aborts a conflicting rebase and stops before writing", async () => {
    const { store, git } = setup();
    git.local.push("local-1");
    git.remote.push("remote-1");
    git.conflict = true;
    await assert.rejects(runWrite({ store, git }, DEFAULT_SYNC_SETTING, writeSpec), /conflict with its remote; the rebase was aborted/);
    assert.ok(git.calls.includes("abortRebase"));
    assert.equal(git.rebaseInProgress, false);
    assert.deepEqual(git.commits, []);
    assert.deepEqual(git.remote, ["base", "remote-1"]);
    assert.equal(git.held, false);
  });

  test("stops without pushing when the rebase brings a duplicate change ID", async () => {
    const { store, git } = setup();
    git.local.push("local-1");
    git.remote.push("remote-1");
    git.onRebase = () => store.addChange("nautilus-logbook", "NLO-0001-other");
    await assert.rejects(runWrite({ store, git }, DEFAULT_SYNC_SETTING, writeSpec), (error: Error) => {
      assert.match(error.message, /change ID 'NLO-0001' is used by more than one change folder/);
      return true;
    });
    assert.ok(!git.calls.includes("push"));
    assert.deepEqual(git.remote, ["base", "remote-1"]);
  });

  test("warns and commits locally when the remote cannot be reached; a later sync pushes", async () => {
    const { store, git } = setup();
    git.unreachable = true;
    const result = await runWrite({ store, git }, DEFAULT_SYNC_SETTING, writeSpec);
    assert.equal(result.commit, "commit-1");
    assert.equal(result.sync?.pushed, false);
    assert.equal(result.sync?.warnings.length, 2);
    assert.match(result.sync!.warnings[0], /^cannot reach the remote of changes\/ \(remote not found\); working locally$/);
    assert.match(result.sync!.warnings[1], /the commit stays local until a later write or logbook sync pushes it$/);
    assert.deepEqual(git.remote, ["base"]);

    git.unreachable = false;
    const plan = (): WritePlan => ({ changeId: "NLO-0001", files: [{ path: SPEC, text: NEW_TEXT }], message: "m" });
    const later = await runWrite({ store, git }, DEFAULT_SYNC_SETTING, plan);
    assert.equal(later.commit, null);
    assert.equal(later.sync?.pushed, true);
    assert.deepEqual(git.remote, ["base", "commit-1"]);
  });

  test("with sync off, never reaches the remote", async () => {
    const { store, git } = setup();
    const result = await runWrite({ store, git }, OFF, writeSpec);
    assert.equal(result.sync, null);
    assert.ok(!git.calls.some((call) => ["fetchRemote", "push", "upstream"].includes(call)));
    assert.deepEqual(git.remote, ["base"]);
  });

  test("without an upstream, syncs nothing and reports nothing", async () => {
    const { store, git } = setup();
    git.upstreamName = null;
    const result = await runWrite({ store, git }, DEFAULT_SYNC_SETTING, writeSpec);
    assert.equal(result.sync, null);
    assert.ok(!git.calls.some((call) => ["fetchRemote", "push"].includes(call)));
  });
});

describe("sync on read", () => {
  test("pulls only when the last fetch is older than the interval", async () => {
    const git = new FakeGit();
    git.remote.push("remote-1");
    git.fetchAge = 10;
    assert.deepEqual(await syncBeforeRead({ git }, DEFAULT_SYNC_SETTING), { pulled: false, pushed: false, warnings: [] });
    assert.ok(!git.calls.includes("fetchRemote"));
    git.fetchAge = 31;
    assert.deepEqual(await syncBeforeRead({ git }, DEFAULT_SYNC_SETTING), { pulled: true, pushed: false, warnings: [] });
    assert.deepEqual(git.local, ["base", "remote-1"]);
  });

  test("pulls when the remote was never fetched", async () => {
    const git = new FakeGit();
    assert.equal((await syncBeforeRead({ git }, DEFAULT_SYNC_SETTING)).pulled, false);
    assert.ok(git.calls.includes("fetchRemote"));
  });

  test("an interval of 0 pulls on every read, and off never reaches the remote", async () => {
    const git = new FakeGit();
    git.fetchAge = 0;
    await syncBeforeRead({ git }, { type: "interval", seconds: 0 });
    await syncBeforeRead({ git }, { type: "interval", seconds: 0 });
    assert.equal(git.calls.filter((call) => call === "fetchRemote").length, 2);
    const off = new FakeGit();
    await syncBeforeRead({ git: off }, OFF);
    assert.deepEqual(off.calls, []);
  });

  test("never rebases or pushes, and warns on a diverged branch", async () => {
    const git = new FakeGit();
    git.local.push("local-1");
    git.remote.push("remote-1");
    const report = await syncBeforeRead({ git }, DEFAULT_SYNC_SETTING);
    assert.deepEqual(report.warnings, ["changes/ and its remote have diverged; showing the local state. Run logbook sync"]);
    assert.deepEqual(git.local, ["base", "local-1"]);
    assert.ok(!git.calls.some((call) => ["rebaseOntoUpstream", "push"].includes(call)));
  });

  test("warns and reads locally when the remote cannot be reached", async () => {
    const git = new FakeGit();
    git.unreachable = true;
    const report = await syncBeforeRead({ git }, DEFAULT_SYNC_SETTING);
    assert.deepEqual(report.warnings, ["cannot reach the remote of changes/ (remote not found); showing the local state"]);
  });

  test("without an upstream, reaches nothing and reports nothing", async () => {
    const git = new FakeGit();
    git.upstreamName = null;
    assert.deepEqual(await syncBeforeRead({ git }, DEFAULT_SYNC_SETTING), { pulled: false, pushed: false, warnings: [] });
    assert.deepEqual(git.calls, ["upstream"]);
  });
});

describe("sync command", () => {
  test("reports each outcome", async () => {
    const { store, git } = setup();
    const run = () => sync({ store, git }, DEFAULT_SYNC_SETTING);
    assert.equal((await run()).outcome, "nothing to do");
    git.remote.push("remote-1");
    assert.deepEqual(await run(), { exitCode: 0, outcome: "pulled", pulled: true, pushed: false });
    git.local.push("local-1");
    assert.deepEqual(await run(), { exitCode: 0, outcome: "pushed", pulled: false, pushed: true });
    git.local.push("local-2");
    git.remote.push("remote-2");
    assert.deepEqual(await run(), { exitCode: 0, outcome: "pulled and pushed", pulled: true, pushed: true });
    assert.deepEqual(git.remote, ["base", "remote-1", "local-1", "remote-2", "local-2"]);
    assert.equal(git.calls.filter((call) => call === "rebaseOntoUpstream").length, 1);
    assert.deepEqual(forcePushes(git), []);
  });

  test("reports no remote, off, and an unreachable remote as an error", async () => {
    const { store, git } = setup();
    assert.equal((await sync({ store, git }, OFF)).outcome, "off");
    git.unreachable = true;
    await assert.rejects(sync({ store, git }, DEFAULT_SYNC_SETTING), new CommandError("cannot reach the remote of changes/ (remote not found)"));
    assert.equal(git.held, false);
    git.upstreamName = null;
    assert.equal((await sync({ store, git }, DEFAULT_SYNC_SETTING)).outcome, "no remote");
  });
});
