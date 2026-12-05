import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { FileStore } from "../src/adapters/file-store.ts";
import { GitCli } from "../src/adapters/git-cli.ts";
import { claim } from "../src/commands/claim.ts";
import { syncBeforeRead } from "../src/commands/read-sync.ts";
import { sync } from "../src/commands/sync-command.ts";
import { DEFAULT_SYNC_SETTING, type SyncSetting } from "../src/commands/sync.ts";
import { runWrite, type WritePlan } from "../src/commands/write-flow.ts";
import { CommandError } from "../src/domain/change.ts";
import { failure } from "./helpers/errors.ts";
import { FakeGit } from "./fakes/fake-git.ts";
import { documentText, MemoryStore } from "./fakes/memory-store.ts";
import { oneVolume } from "./fakes/volume-ports.ts";
import type { VolumePorts } from "../src/commands/ports.ts";
import { bareRemote, cloneRemote, git, put, subjects } from "./helpers/git.ts";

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

type ReadMachine = { changes: string; ports: VolumePorts; git: GitCli };
type ReadRemote = { remote: string; a: ReadMachine; b: ReadMachine };

async function readMachine(root: string): Promise<ReadMachine> {
  const changes = join(root, "local", "volumes", "private");
  await mkdir(join(root, "local", "volumes"), { recursive: true });
  const git = new GitCli(changes, { timeoutSeconds: 20 });
  const store = new FileStore(root, changes, "private");
  return { changes, git, ports: oneVolume(store, git) };
}

async function withReadRemote(run: (setup: ReadRemote) => Promise<void>): Promise<void> {
  const outside = await mkdtemp(join(tmpdir(), "logbook-read-sync-"));
  try {
    const remote = await bareRemote(outside, "remote.git", { "nautilus-bridge": "NBR", "nautilus-logbook": "NLO" });
    const a = await readMachine(join(outside, "a"));
    const b = await readMachine(join(outside, "b"));
    cloneRemote(remote, a.changes);
    cloneRemote(remote, b.changes);
    await run({ remote, a, b });
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
}

async function addDraft(changes: string, repository: string, folder: string): Promise<void> {
  await put(join(changes, repository, folder, "spec.md"), documentText("status: draft"));
  await put(join(changes, repository, folder, "plan.md"), documentText("status: draft"));
  git(changes, "add", repository);
  git(changes, "commit", "--quiet", "-m", `draft ${folder}`);
}

describe("sync on write", () => {
  test("pulls the remote's commits with a fast-forward before writing", async () => {
    const { store, git } = setup();
    git.remote.push("remote-1");
    const result = await runWrite(oneVolume(store, git), DEFAULT_SYNC_SETTING, writeSpec);
    assert.deepEqual(git.remote, ["base", "remote-1", "commit-1"]);
    assert.deepEqual(result.sync, { pulled: true, pushed: true, warnings: [] });
    assert.ok(!git.calls.includes("rebaseOntoUpstream"));
  });

  test("rebases a diverged branch once, checks, and pushes both commits", async () => {
    const { store, git } = setup();
    git.local.push("local-1");
    git.remote.push("remote-1");
    await runWrite(oneVolume(store, git), DEFAULT_SYNC_SETTING, writeSpec);
    assert.equal(git.calls.filter((call) => call === "rebaseOntoUpstream").length, 1);
    assert.deepEqual(git.remote, ["base", "remote-1", "local-1", "commit-1"]);
    assert.deepEqual(forcePushes(git), []);
  });

  test("rebases a rejected push once, checks, and pushes again", async () => {
    const { store, git } = setup();
    git.rejectPushes = 1;
    const result = await runWrite(oneVolume(store, git), DEFAULT_SYNC_SETTING, writeSpec);
    assert.deepEqual(
      git.calls.filter((call) => call === "push" || call === "rebaseOntoUpstream"),
      ["push", "rebaseOntoUpstream", "push"],
    );
    assert.deepEqual(git.remote, ["base", "other-1", "commit-1"]);
    assert.equal(result.commit, "commit-1");
  });

  test("stops when the push is rejected again, keeping the local commit", async () => {
    const { store, git } = setup();
    git.rejectPushes = 2;
    await assert.rejects(
      runWrite(oneVolume(store, git), DEFAULT_SYNC_SETTING, writeSpec),
      failure(
        "committed commit-1 in volume 'private' but did not push it: the remote of volume 'private' rejected the push again; run logbook sync",
      ),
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
    await assert.rejects(
      runWrite(oneVolume(store, git), DEFAULT_SYNC_SETTING, writeSpec),
      /conflict with its remote; the rebase was aborted/,
    );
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
    await assert.rejects(runWrite(oneVolume(store, git), DEFAULT_SYNC_SETTING, writeSpec), (error: Error) => {
      assert.match(error.message, /change ID 'NLO-0001' is used by more than one change folder/);
      return true;
    });
    assert.ok(!git.calls.includes("push"));
    assert.deepEqual(git.remote, ["base", "remote-1"]);
  });

  test("warns and commits locally when the remote cannot be reached; a later sync pushes", async () => {
    const { store, git } = setup();
    git.unreachable = true;
    const result = await runWrite(oneVolume(store, git), DEFAULT_SYNC_SETTING, writeSpec);
    assert.equal(result.commit, "commit-1");
    assert.equal(result.sync?.pushed, false);
    assert.equal(result.sync?.warnings.length, 2);
    assert.match(
      result.sync!.warnings[0],
      /^cannot reach the remote of volume 'private' \(remote not found\); working locally$/,
    );
    assert.match(result.sync!.warnings[1], /the commit stays local until a later write or logbook sync pushes it$/);
    assert.deepEqual(git.remote, ["base"]);

    git.unreachable = false;
    const plan = (): WritePlan => ({ changeId: "NLO-0001", files: [{ path: SPEC, text: NEW_TEXT }], message: "m" });
    const later = await runWrite(oneVolume(store, git), DEFAULT_SYNC_SETTING, plan);
    assert.equal(later.commit, null);
    assert.equal(later.sync?.pushed, true);
    assert.deepEqual(git.remote, ["base", "commit-1"]);
  });

  test("with sync off, never reaches the remote", async () => {
    const { store, git } = setup();
    const result = await runWrite(oneVolume(store, git), OFF, writeSpec);
    assert.equal(result.sync, null);
    assert.ok(!git.calls.some((call) => ["fetchRemote", "push", "upstream"].includes(call)));
    assert.deepEqual(git.remote, ["base"]);
  });

  test("without an upstream, syncs nothing and reports nothing", async () => {
    const { store, git } = setup();
    git.upstreamName = null;
    const result = await runWrite(oneVolume(store, git), DEFAULT_SYNC_SETTING, writeSpec);
    assert.equal(result.sync, null);
    assert.ok(!git.calls.some((call) => ["fetchRemote", "push"].includes(call)));
  });
});

describe("sync on read", () => {
  test("pulls only when the last fetch is older than the interval", async () => {
    const git = new FakeGit();
    git.remote.push("remote-1");
    git.fetchAge = 10;
    assert.deepEqual(await syncBeforeRead(oneVolume(new MemoryStore(), git), DEFAULT_SYNC_SETTING), {
      pulled: false,
      pushed: false,
      warnings: [],
    });
    assert.ok(!git.calls.includes("fetchRemote"));
    git.fetchAge = 31;
    assert.deepEqual(await syncBeforeRead(oneVolume(new MemoryStore(), git), DEFAULT_SYNC_SETTING), {
      pulled: true,
      pushed: false,
      warnings: [],
    });
    assert.deepEqual(git.local, ["base", "remote-1"]);
  });

  test("pulls when the remote was never fetched", async () => {
    const git = new FakeGit();
    assert.equal((await syncBeforeRead(oneVolume(new MemoryStore(), git), DEFAULT_SYNC_SETTING)).pulled, false);
    assert.ok(git.calls.includes("fetchRemote"));
  });

  test("does not wait for a held lock and skips that volume without a warning", async () => {
    const git = new FakeGit();
    git.lockHeld = true;
    git.remote.push("remote-1");
    const report = await syncBeforeRead(oneVolume(new MemoryStore(), git), { type: "interval", seconds: 0 });
    assert.deepEqual(report, { pulled: false, pushed: false, warnings: [] });
    assert.deepEqual(git.local, ["base"]);
    assert.ok(git.calls.includes("lock 0"));
    assert.ok(!git.calls.some((call) => ["pullFastForward", "release"].includes(call)));

    git.lockHeld = false;
    git.fetchAge = 31;
    const later = await syncBeforeRead(oneVolume(new MemoryStore(), git), DEFAULT_SYNC_SETTING);
    assert.equal(later.pulled, true);
    assert.deepEqual(git.local, ["base", "remote-1"]);
  });

  test("warns when reconciliation throws and releases the lock", async () => {
    const git = new FakeGit();
    git.pullFastForward = async () => {
      throw new Error("pull failed");
    };
    const report = await syncBeforeRead(oneVolume(new MemoryStore(), git), { type: "interval", seconds: 0 });
    assert.match(report.warnings[0], /volume 'private'.*pull failed/);
    assert.equal(git.held, false);
    assert.ok(git.calls.includes("release"));
  });

  test("syncs once inside an interval and releases the lock", async () => {
    const git = new FakeGit();
    git.fetchAge = 31;
    git.remote.push("remote-1");
    const ports = oneVolume(new MemoryStore(), git);
    await syncBeforeRead(ports, DEFAULT_SYNC_SETTING);
    await syncBeforeRead(ports, DEFAULT_SYNC_SETTING);
    assert.equal(git.calls.filter((call) => call === "fetchRemote").length, 1);
    assert.equal(git.calls.filter((call) => call === "lock 0").length, 1);
    assert.ok(git.calls.filter((call) => call === "push").length <= 1);
    assert.equal(git.held, false);
  });

  test("an interval of 0 pulls on every read, and off never reaches the remote", async () => {
    const git = new FakeGit();
    git.fetchAge = 0;
    await syncBeforeRead(oneVolume(new MemoryStore(), git), { type: "interval", seconds: 0 });
    await syncBeforeRead(oneVolume(new MemoryStore(), git), { type: "interval", seconds: 0 });
    assert.equal(git.calls.filter((call) => call === "fetchRemote").length, 2);
    const off = new FakeGit();
    await syncBeforeRead(oneVolume(new MemoryStore(), off), OFF);
    assert.deepEqual(off.calls, []);
  });

  test("rebases and pushes clean local commits when the branch has diverged", async () => {
    const git = new FakeGit();
    git.local.push("local-1");
    git.remote.push("remote-1");
    const report = await syncBeforeRead(oneVolume(new MemoryStore(), git), DEFAULT_SYNC_SETTING);
    assert.deepEqual(report, { pulled: true, pushed: true, warnings: [] });
    assert.deepEqual(git.remote, ["base", "remote-1", "local-1"]);
    assert.ok(git.calls.includes("rebaseOntoUpstream"));
    assert.ok(git.calls.includes("push"));
    assert.deepEqual(forcePushes(git), []);
  });

  test("pushes an ahead volume on read", async () => {
    const git = new FakeGit();
    git.local.push("local-1");
    const report = await syncBeforeRead(oneVolume(new MemoryStore(), git), DEFAULT_SYNC_SETTING);
    assert.deepEqual(report, { pulled: false, pushed: true, warnings: [] });
    assert.deepEqual(git.remote, ["base", "local-1"]);
  });

  test("does not rebase or push a volume with uncommitted document edits", async () => {
    const git = new FakeGit();
    git.local.push("local-1");
    git.dirty.add(SPEC);
    const store = new MemoryStore().addChange("nautilus-logbook", "NLO-0001-example");
    const report = await syncBeforeRead(oneVolume(store, git), DEFAULT_SYNC_SETTING);
    assert.deepEqual(report.warnings, ["volume 'private' has uncommitted edits; showing the local state"]);
    assert.deepEqual(git.remote, ["base"]);
    assert.ok(!git.calls.some((call) => ["rebaseOntoUpstream", "push"].includes(call)));
  });

  test("rebases once more when the first push is rejected", async () => {
    const git = new FakeGit();
    git.local.push("local-1");
    git.rejectPushes = 1;
    const report = await syncBeforeRead(oneVolume(new MemoryStore(), git), DEFAULT_SYNC_SETTING);
    assert.deepEqual(report, { pulled: true, pushed: true, warnings: [] });
    assert.deepEqual(
      git.calls.filter((call) => ["push", "rebaseOntoUpstream"].includes(call)),
      ["push", "rebaseOntoUpstream", "push"],
    );
    assert.deepEqual(git.remote, ["base", "other-1", "local-1"]);
    assert.deepEqual(forcePushes(git), []);
  });

  test("warns when the remote cannot be reached or a read sync times out", async () => {
    const unreachable = new FakeGit();
    unreachable.unreachable = true;
    const offline = await syncBeforeRead(oneVolume(new MemoryStore(), unreachable), DEFAULT_SYNC_SETTING);
    assert.match(offline.warnings[0], /volume 'private'.*remote not found.*commit stays local/);

    const timedOut = new FakeGit();
    timedOut.local.push("local-1");
    timedOut.push = async () => {
      timedOut.calls.push("push");
      return { type: "timeout" };
    };
    const timeoutReport = await syncBeforeRead(oneVolume(new MemoryStore(), timedOut), DEFAULT_SYNC_SETTING);
    assert.match(timeoutReport.warnings[0], /volume 'private'.*Git timed out.*commit stays local/);
    assert.deepEqual(timedOut.remote, ["base"]);
  });

  test("a failed rebase check warns, pushes nothing, and does not stop another volume", async () => {
    const firstStore = new MemoryStore("first").addChange("nautilus-logbook", "NLO-0001-first");
    const firstGit = new FakeGit();
    firstGit.local.push("local-1");
    firstGit.remote.push("remote-1");
    firstGit.onRebase = () => firstStore.addChange("nautilus-logbook", "NLO-0001-duplicate");
    const secondStore = new MemoryStore("second");
    const secondGit = new FakeGit();
    secondGit.local.push("local-2");
    const ports: VolumePorts = {
      rootStore: new MemoryStore("root"),
      volumes: [
        { name: "first", store: firstStore, git: firstGit },
        { name: "second", store: secondStore, git: secondGit },
      ],
    };

    const report = await syncBeforeRead(ports, DEFAULT_SYNC_SETTING);
    assert.match(report.warnings[0], /change ID 'NLO-0001' is used by more than one change folder/);
    assert.ok(!firstGit.calls.includes("push"));
    assert.ok(!firstGit.rebaseInProgress);
    assert.ok(secondGit.calls.includes("push"));
    assert.deepEqual(secondGit.remote, ["base", "local-2"]);
  });

  test("without an upstream, reaches nothing and reports nothing", async () => {
    const git = new FakeGit();
    git.upstreamName = null;
    assert.deepEqual(await syncBeforeRead(oneVolume(new MemoryStore(), git), DEFAULT_SYNC_SETTING), {
      pulled: false,
      pushed: false,
      warnings: [],
    });
    assert.deepEqual(git.calls, ["upstream"]);
  });
});

describe("sync command", () => {
  test("reports each outcome", async () => {
    const { store, git } = setup();
    const run = () => sync(oneVolume(store, git), DEFAULT_SYNC_SETTING);
    assert.equal((await run()).outcome, "nothing to do");
    git.remote.push("remote-1");
    assert.deepEqual(await run(), {
      exitCode: 0,
      outcome: "pulled",
      pulled: true,
      pushed: false,
      volumes: [{ volume: "private", outcome: "pulled", pulled: true, pushed: false }],
      warnings: [],
    });
    git.local.push("local-1");
    assert.deepEqual(await run(), {
      exitCode: 0,
      outcome: "pushed",
      pulled: false,
      pushed: true,
      volumes: [{ volume: "private", outcome: "pushed", pulled: false, pushed: true }],
      warnings: [],
    });
    git.local.push("local-2");
    git.remote.push("remote-2");
    assert.deepEqual(await run(), {
      exitCode: 0,
      outcome: "pulled and pushed",
      pulled: true,
      pushed: true,
      volumes: [{ volume: "private", outcome: "pulled and pushed", pulled: true, pushed: true }],
      warnings: [],
    });
    assert.deepEqual(git.remote, ["base", "remote-1", "local-1", "remote-2", "local-2"]);
    assert.equal(git.calls.filter((call) => call === "rebaseOntoUpstream").length, 1);
    assert.deepEqual(forcePushes(git), []);
  });

  test("reports no remote, off, and an unreachable remote as an error", async () => {
    const { store, git } = setup();
    assert.equal((await sync(oneVolume(store, git), OFF)).outcome, "off");
    git.unreachable = true;
    const failed = await sync(oneVolume(store, git), DEFAULT_SYNC_SETTING);
    assert.equal(failed.outcome, "failed");
    assert.deepEqual(failed.warnings, [
      "volume 'private': cannot reach the remote of volume 'private' (remote not found)",
    ]);
    assert.equal(failed.volumes[0].outcome, "failed");
    assert.equal(git.held, false);
    git.upstreamName = null;
    assert.equal((await sync(oneVolume(store, git), DEFAULT_SYNC_SETTING)).outcome, "no remote");
  });
});

describe("claim", () => {
  const APPROVED = "status: approved\napproved: 2026-11-01";
  const DOCUMENTS = { spec: APPROVED, plan: APPROVED, tasks: "status: approved\napproved: 2026-11-02" };
  const LAPTOP = { changeId: "NLO-0001", machine: "laptop-1", remote: "https://example.com/x.git", branch: "feat/x" };

  function approved(): { store: MemoryStore; git: FakeGit } {
    return {
      store: new MemoryStore().addChange("nautilus-logbook", "NLO-0001-example", DOCUMENTS),
      git: new FakeGit(),
    };
  }

  test("sets the machine, remote, and branch in one commit and keeps every status and date", async () => {
    const { store, git } = approved();
    const result = await claim(oneVolume(store, git), DEFAULT_SYNC_SETTING, LAPTOP);
    assert.deepEqual(result.statuses, { spec: "approved", plan: "approved", tasks: "approved" });
    assert.equal(
      store.text(SPEC),
      documentText(`${APPROVED}\nclaimed-by: laptop-1\nremote: https://example.com/x.git\nbranch: feat/x`),
    );
    assert.deepEqual(
      git.commits.map((commit) => commit.message),
      ["🔧 chore(logbook): claim NLO-0001 on laptop-1"],
    );
    assert.deepEqual(git.remote, ["base", "commit-1"]);
  });

  test("the same claim again makes no commit, and another machine is refused", async () => {
    const { store, git } = approved();
    await claim(oneVolume(store, git), DEFAULT_SYNC_SETTING, LAPTOP);
    assert.equal((await claim(oneVolume(store, git), DEFAULT_SYNC_SETTING, LAPTOP)).commit, null);
    await assert.rejects(
      claim(oneVolume(store, git), DEFAULT_SYNC_SETTING, { changeId: "NLO-0001", machine: "desktop" }),
      failure("cannot claim NLO-0001: it is claimed by laptop-1"),
    );
    assert.equal(git.commits.length, 1);
  });

  test("refuses a draft task list", async () => {
    const { store, git } = approved();
    store.setDocument("nautilus-logbook", "NLO-0001-example", "tasks", documentText("status: draft"));
    await assert.rejects(
      claim(oneVolume(store, git), DEFAULT_SYNC_SETTING, LAPTOP),
      failure("cannot claim NLO-0001: tasks must be approved"),
    );
    assert.deepEqual(git.commits, []);
  });

  test("removes its commit and restores spec.md when the push is rejected again", async () => {
    const { store, git } = approved();
    const before = store.text(SPEC);
    git.onUndo = () => store.setDocument("nautilus-logbook", "NLO-0001-example", "spec", before!);
    git.rejectPushes = 2;
    await assert.rejects(claim(oneVolume(store, git), DEFAULT_SYNC_SETTING, LAPTOP), (error: Error) => {
      assert.match(error.message, /^no claim was made: the remote of volume 'private' rejected the push again/);
      return true;
    });
    assert.deepEqual(git.commits, []);
    assert.ok(!git.local.includes("commit-1"));
    assert.equal(store.text(SPEC), before);
    assert.equal(git.held, false);
  });

  test("keeps the undo failure message and names the commit", async () => {
    const { store, git } = approved();
    git.rejectPushes = 2;
    git.undoLastCommit = async () => ({ type: "failed", message: "restore broke" });

    await assert.rejects(
      claim(oneVolume(store, git), DEFAULT_SYNC_SETTING, LAPTOP),
      failure(
        "the push failed (the remote of volume 'private' rejected the push again; run logbook sync), and commit commit-1 in volume 'private' could not be removed: restore broke",
      ),
    );
    assert.ok(git.local.includes("commit-1"));
  });

  test("keeps an unexpected push error after removing the claim commit", async () => {
    const { store, git } = approved();
    const before = store.text(SPEC);
    git.onUndo = () => store.setDocument("nautilus-logbook", "NLO-0001-example", "spec", before!);
    git.push = async () => {
      throw new Error("unexpected push crash");
    };

    await assert.rejects(claim(oneVolume(store, git), DEFAULT_SYNC_SETTING, LAPTOP), (error: Error) => {
      assert.equal(error.message, "no claim was made: unexpected push crash");
      assert.ok(!(error instanceof CommandError));
      return true;
    });
    assert.deepEqual(git.commits, []);
    assert.ok(!git.local.includes("commit-1"));
    assert.ok(git.calls.includes("undoLastCommit"));
    assert.equal(store.text(SPEC), before);
  });

  test("checks the claim again after a rebase and removes its commit when the remote changed the change", async () => {
    const { store, git } = approved();
    const before = store.text(SPEC);
    git.onUndo = () => store.setDocument("nautilus-logbook", "NLO-0001-example", "spec", before!);
    git.rejectPushes = 1;
    git.onRebase = () =>
      store.setDocument(
        "nautilus-logbook",
        "NLO-0001-example",
        "spec",
        documentText("status: abandoned\nreason: x\nclaimed-by: laptop-1"),
      );
    await assert.rejects(
      claim(oneVolume(store, git), DEFAULT_SYNC_SETTING, LAPTOP),
      failure("no claim was made: cannot claim NLO-0001: it is abandoned"),
    );
    assert.deepEqual(git.commits, []);
    assert.ok(!git.remote.includes("commit-1"));
    assert.equal(store.text(SPEC), before);
  });

  test("fails with claim-raced and removes its commit when the remote changed the claim during the rebase", async () => {
    const { store, git } = approved();
    const before = store.text(SPEC);
    git.onUndo = () => store.setDocument("nautilus-logbook", "NLO-0001-example", "spec", before!);
    git.rejectPushes = 1;
    // The rebased spec has lost the claim, so the claim's rules give another text.
    git.onRebase = () => store.setDocument("nautilus-logbook", "NLO-0001-example", "spec", before!);
    await assert.rejects(
      claim(oneVolume(store, git), DEFAULT_SYNC_SETTING, { changeId: "NLO-0001", machine: "laptop-1" }),
      {
        code: "claim-raced",
        message: "no claim was made: cannot claim NLO-0001: the remote changed its claim",
        details: { change_id: "NLO-0001", machine: "laptop-1" },
      },
    );
    assert.deepEqual(git.commits, []);
    assert.equal(store.text(SPEC), before);
  });

  test("removes its commit when the push cannot reach the remote or times out", async () => {
    for (const outcome of [{ type: "unreachable", message: "remote not found" }, { type: "timeout" }] as const) {
      const { store, git } = approved();
      const before = store.text(SPEC);
      git.onUndo = () => store.setDocument("nautilus-logbook", "NLO-0001-example", "spec", before!);
      git.push = async () => outcome;
      await assert.rejects(
        claim(oneVolume(store, git), DEFAULT_SYNC_SETTING, LAPTOP),
        /^Error: no claim was made: cannot reach the remote of volume 'private'/,
      );
      assert.deepEqual(git.commits, []);
      assert.equal(store.text(SPEC), before);
    }
  });

  test("fails without a commit when the remote cannot be reached", async () => {
    const { store, git } = approved();
    git.unreachable = true;
    await assert.rejects(
      claim(oneVolume(store, git), DEFAULT_SYNC_SETTING, LAPTOP),
      failure("cannot reach the remote of volume 'private' (remote not found)"),
    );
    assert.deepEqual(git.commits, []);
    assert.deepEqual(store.written, []);
  });

  test("refuses with syncing off and an upstream, and commits locally without an upstream", async () => {
    const { store, git } = approved();
    await assert.rejects(
      claim(oneVolume(store, git), OFF, LAPTOP),
      /^Error: syncing is off, but volume 'private' has a remote/,
    );
    assert.ok(!git.calls.some((call) => call.startsWith("lock")));
    git.upstreamName = null;
    const result = await claim(oneVolume(store, git), OFF, LAPTOP);
    assert.equal(result.commit, "commit-1");
    assert.equal(result.sync, null);
  });
});

describe("sync on read with real Git", () => {
  test("pushes a local commit and leaves the branch level with its remote", async () => {
    await withReadRemote(async ({ remote, b }) => {
      await addDraft(b.changes, "nautilus-bridge", "NBR-0001-ahead");
      const report = await syncBeforeRead(b.ports, { type: "interval", seconds: 0 });
      assert.deepEqual(report, { pulled: false, pushed: true, warnings: [] });
      assert.ok(subjects(remote, "main").includes("draft NBR-0001-ahead"));
      assert.deepEqual(await b.git.aheadBehind(), { ahead: 0, behind: 0 });
      assert.equal(git(b.changes, "status", "--porcelain"), "");
    });
  });

  test("rebases disjoint commits and pushes both to the remote", async () => {
    await withReadRemote(async ({ remote, a, b }) => {
      await addDraft(a.changes, "nautilus-logbook", "NLO-0001-remote");
      git(a.changes, "push", "--quiet");
      await addDraft(b.changes, "nautilus-bridge", "NBR-0001-local");

      const report = await syncBeforeRead(b.ports, { type: "interval", seconds: 0 });
      assert.deepEqual(report, { pulled: true, pushed: true, warnings: [] });
      assert.ok(subjects(remote, "main").includes("draft NLO-0001-remote"));
      assert.ok(subjects(remote, "main").includes("draft NBR-0001-local"));
      assert.equal(git(b.changes, "status", "--porcelain"), "");
    });
  });
});

describe("claim with a real remote", () => {
  const FOLDER = "nautilus-logbook/NLO-0001-example";
  const APPROVED = "status: approved\napproved: 2026-11-01";
  type Machine = { root: string; changes: string; ports: VolumePorts };
  type Remote = { outside: string; remote: string; a: Machine; b: Machine };

  async function machine(root: string): Promise<Machine> {
    await mkdir(root, { recursive: true });
    const changes = join(root, "changes");
    const store = new FileStore(root, changes, "private");
    const git = new GitCli(changes, { timeoutSeconds: 20 });
    return { root, changes, ports: oneVolume(store, git) };
  }

  async function addChange(changes: string): Promise<void> {
    await put(join(changes, FOLDER, "spec.md"), documentText(APPROVED));
    await put(join(changes, FOLDER, "plan.md"), documentText(APPROVED));
    await put(join(changes, FOLDER, "tasks.md"), documentText("status: approved\napproved: 2026-11-02"));
    git(changes, "add", ".");
    git(changes, "commit", "--quiet", "-m", "add NLO-0001");
  }

  /** Two machines whose changes/ are clones of one bare remote with an approved change. */
  async function withRemote(run: (setup: Remote) => Promise<void>): Promise<void> {
    const outside = await mkdtemp(join(tmpdir(), "logbook-claim-"));
    try {
      const remote = await bareRemote(outside);
      const seed = cloneRemote(remote, join(outside, "seeded"));
      await addChange(seed);
      git(seed, "push", "--quiet", "origin", "HEAD:main");
      const a = await machine(join(outside, "a"));
      const b = await machine(join(outside, "b"));
      cloneRemote(remote, a.changes);
      cloneRemote(remote, b.changes);
      await run({ outside, remote, a, b });
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  }

  const spec = (book: Machine) => readFile(join(book.changes, FOLDER, "spec.md"), "utf8");
  const claimOn = (book: Machine, name: string, setting: SyncSetting = DEFAULT_SYNC_SETTING) =>
    claim(book.ports, setting, { changeId: "NLO-0001", machine: name });

  test("of two machines, only the first claim reaches the remote", async () => {
    await withRemote(async ({ remote, a, b }) => {
      const first = await claimOn(a, "laptop-1");
      assert.equal(first.sync?.pushed, true);
      assert.equal(subjects(remote, "main")[0], "🔧 chore(logbook): claim NLO-0001 on laptop-1");
      await assert.rejects(claimOn(b, "desktop"), failure("cannot claim NLO-0001: it is claimed by laptop-1"));
      assert.ok(!subjects(b.changes).some((subject) => subject.includes("desktop")));
      assert.match(await spec(b), /\nclaimed-by: laptop-1\n/);
      assert.equal(git(b.changes, "status", "--porcelain"), "");
    });
  });

  test("a claim whose push loses the race and whose rebase conflicts leaves no commit", async () => {
    await withRemote(async ({ outside, remote, a, b }) => {
      // A claims without pushing. B's pre-push hook pushes A's claim first, so B's push is rejected.
      await put(join(a.changes, FOLDER, "spec.md"), documentText(`${APPROVED}\nclaimed-by: laptop-1`));
      git(a.changes, "commit", "--quiet", "-am", "🔧 chore(logbook): claim NLO-0001 on laptop-1");
      const hook = join(b.changes, ".git", "hooks", "pre-push");
      const marker = join(outside, "pushed");
      await put(
        hook,
        `#!/bin/sh\nunset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE\nif [ ! -e "${marker}" ]; then touch "${marker}"; git -C "${a.changes}" push --quiet origin HEAD:main || exit 1; fi\n`,
      );
      await chmod(hook, 0o755);
      const before = git(b.changes, "rev-parse", "HEAD");
      const original = await spec(b);

      await assert.rejects(claimOn(b, "desktop"), (error: Error) => {
        assert.match(
          error.message,
          /^no claim was made: the local commits in volume 'private' conflict with its remote; the rebase was aborted/,
        );
        return true;
      });
      assert.equal(subjects(remote, "main")[0], "🔧 chore(logbook): claim NLO-0001 on laptop-1");
      assert.equal(git(b.changes, "rev-parse", "HEAD"), before);
      assert.equal(await spec(b), original);
      assert.equal(git(b.changes, "status", "--porcelain"), "");
      assert.ok(
        !existsSync(join(b.changes, ".git", "rebase-merge")) && !existsSync(join(b.changes, ".git", "rebase-apply")),
      );
    });
  });

  test("a claim whose push loses the race to a reset of the change is checked again and leaves no commit", async () => {
    await withRemote(async ({ outside, remote, a, b }) => {
      // The fields between status and the claim keep the rebase clean.
      const fields = "ticket: NLO-1\nremote: https://example.com/x.git\nbranch: feat/x";
      await put(join(a.changes, FOLDER, "spec.md"), documentText(`${APPROVED}\n${fields}`));
      git(a.changes, "commit", "--quiet", "-am", "record fields");
      git(a.changes, "push", "--quiet");
      git(b.changes, "pull", "--quiet");
      for (const document of ["plan", "tasks"])
        await put(join(a.changes, FOLDER, `${document}.md`), documentText("status: draft"));
      await put(join(a.changes, FOLDER, "spec.md"), documentText(`status: draft\n${fields}`));
      git(a.changes, "commit", "--quiet", "-am", "📝 docs(logbook): draft NLO-0001 plan");
      const hook = join(b.changes, ".git", "hooks", "pre-push");
      const marker = join(outside, "pushed");
      await put(
        hook,
        `#!/bin/sh\nunset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE\nif [ ! -e "${marker}" ]; then touch "${marker}"; git -C "${a.changes}" push --quiet origin HEAD:main || exit 1; fi\n`,
      );
      await chmod(hook, 0o755);

      await assert.rejects(
        claimOn(b, "desktop"),
        failure("no claim was made: cannot claim NLO-0001: spec, plan, tasks must be approved"),
      );
      assert.equal(subjects(remote, "main")[0], "📝 docs(logbook): draft NLO-0001 plan");
      assert.ok(!subjects(b.changes).some((subject) => subject.includes("desktop")));
      assert.doesNotMatch(await spec(b), /claimed-by/);
      assert.equal(git(b.changes, "status", "--porcelain"), "");
    });
  });

  test("fails without a commit when the remote cannot be reached", async () => {
    await withRemote(async ({ outside, b }) => {
      git(b.changes, "remote", "set-url", "origin", join(outside, "missing.git"));
      const before = git(b.changes, "rev-parse", "HEAD");
      await assert.rejects(claimOn(b, "desktop"), /^Error: cannot reach the remote of volume 'private'/);
      assert.equal(git(b.changes, "rev-parse", "HEAD"), before);
      assert.equal(git(b.changes, "status", "--porcelain"), "");
    });
  });

  test("commits without an upstream, and refuses with syncing off and an upstream", async () => {
    await withRemote(async ({ outside, b }) => {
      const before = git(b.changes, "rev-parse", "HEAD");
      await assert.rejects(claimOn(b, "desktop", OFF), /^Error: syncing is off, but volume 'private' has a remote/);
      assert.equal(git(b.changes, "rev-parse", "HEAD"), before);

      const local = await machine(join(outside, "local"));
      git(outside, "init", "--quiet", "--initial-branch=main", local.changes);
      await addChange(local.changes);
      const result = await claimOn(local, "desktop");
      assert.equal(result.sync, null);
      assert.equal(subjects(local.changes)[0], "🔧 chore(logbook): claim NLO-0001 on desktop");
      assert.equal((await claimOn(local, "desktop", OFF)).commit, null);
    });
  });
});
