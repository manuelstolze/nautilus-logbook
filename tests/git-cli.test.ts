import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { GitCli } from "../src/adapters/git-cli.ts";
import { bareRemote, cloneRemote, git, put, subjects } from "./helpers/git.ts";

// The real Git adapter against a local bare repository and two clones.

type Setup = { outside: string; remote: string; a: string; b: string };

async function withRemote(run: (setup: Setup) => Promise<void>): Promise<void> {
  const outside = await mkdtemp(join(tmpdir(), "logbook-git-"));
  try {
    const remote = await bareRemote(outside);
    await run({
      outside,
      remote,
      a: cloneRemote(remote, join(outside, "a")),
      b: cloneRemote(remote, join(outside, "b")),
    });
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
}

async function commitFile(clone: string, path: string, text: string, message = `edit ${path}`): Promise<void> {
  await put(join(clone, path), text);
  git(clone, "add", path);
  git(clone, "commit", "--quiet", "-m", message);
}

describe("GitCli", () => {
  test("commits only the given paths", async () => {
    await withRemote(async ({ a }) => {
      await put(join(a, "repo/ABC-0001-x/spec.md"), "spec\n");
      await put(join(a, "repo/ABC-0001-x/plan.md"), "plan\n");
      await put(join(a, "other.md"), "other\n");
      git(a, "add", "other.md");
      const adapter = new GitCli(a);
      assert.deepEqual(await adapter.isDirty(["repo/ABC-0001-x/spec.md", "README.md"]), ["repo/ABC-0001-x/spec.md"]);
      const result = await adapter.commit(["repo/ABC-0001-x/spec.md"], "📝 docs(logbook): draft ABC-0001 spec");
      assert.equal(result.type, "ok");
      assert.equal(result.type === "ok" && result.commit, git(a, "rev-parse", "HEAD"));
      assert.equal(
        git(a, "show", "--name-only", "--format=%s", "HEAD"),
        "📝 docs(logbook): draft ABC-0001 spec\n\nrepo/ABC-0001-x/spec.md",
      );
      assert.equal(git(a, "status", "--porcelain", "--untracked-files=all"), "A  other.md\n?? repo/ABC-0001-x/plan.md");
    });
  });

  test("undoes the last commit and leaves nothing staged or changed", async () => {
    await withRemote(async ({ a }) => {
      await commitFile(a, "repo/ABC-0001-x/spec.md", "before\n");
      const before = git(a, "rev-parse", "HEAD");
      await put(join(a, "repo/ABC-0001-x/spec.md"), "claimed\n");
      const adapter = new GitCli(a);
      assert.equal(
        (await adapter.commit(["repo/ABC-0001-x/spec.md"], "🔧 chore(logbook): claim ABC-0001 on laptop-1")).type,
        "ok",
      );
      assert.deepEqual(await adapter.undoLastCommit(), { type: "ok", changed: true });
      assert.equal(git(a, "rev-parse", "HEAD"), before);
      assert.equal(await readFile(join(a, "repo/ABC-0001-x/spec.md"), "utf8"), "before\n");
      assert.equal(git(a, "status", "--porcelain", "--untracked-files=all"), "");
    });
  });

  test("undoes a commit that changes and adds files", async () => {
    await withRemote(async ({ a }) => {
      const changed = "repo/ABC-0001-x/spec.md";
      const added = "repo/ABC-0001-x/plan.md";
      await commitFile(a, changed, "before\n");
      const before = git(a, "rev-parse", "HEAD");
      await put(join(a, changed), "after\n");
      await put(join(a, added), "new file\n");

      const adapter = new GitCli(a);
      assert.equal((await adapter.commit([changed, added], "add a file and change another")).type, "ok");
      assert.deepEqual(await adapter.undoLastCommit(), { type: "ok", changed: true });

      assert.equal(git(a, "rev-parse", "HEAD"), before);
      assert.equal(await readFile(join(a, changed), "utf8"), "before\n");
      assert.equal(existsSync(join(a, added)), false);
      assert.equal(git(a, "ls-files", "--", added), "");
      assert.equal(git(a, "status", "--porcelain", "--untracked-files=all"), "");
    });
  });

  test("finds the upstream, or reports none without output", async () => {
    await withRemote(async ({ outside, a }) => {
      assert.equal(await new GitCli(a).upstream(), "origin/main");
      const local = join(outside, "local");
      git(outside, "init", "--quiet", local);
      assert.equal(await new GitCli(local).upstream(), null);
      assert.equal(await new GitCli(local).aheadBehind(), null);
      assert.equal(await new GitCli(local).isRepository(), true);

      // Inside another repository, an empty .git folder is not a repository and has no upstream.
      const nested = join(a, "logbook", "changes");
      await mkdir(join(nested, ".git"), { recursive: true });
      const empty = new GitCli(nested);
      assert.equal(await empty.isRepository(), false);
      assert.equal(await empty.upstream(), null);
      assert.equal(await new GitCli(join(outside, "missing")).upstream(), null);
    });
  });

  test("counts commits against the last fetched upstream without fetching", async () => {
    await withRemote(async ({ a, b }) => {
      const adapter = new GitCli(b);
      assert.deepEqual(await adapter.aheadBehind(), { ahead: 0, behind: 0 });

      await commitFile(b, "local.md", "local\n");
      assert.deepEqual(await adapter.aheadBehind(), { ahead: 1, behind: 0 });
      git(b, "push", "--quiet");
      git(a, "pull", "--quiet");

      await commitFile(a, "remote.md", "remote\n");
      git(a, "push", "--quiet");
      // The remote changed, but this adapter only sees its fetched tracking ref.
      assert.deepEqual(await adapter.aheadBehind(), { ahead: 0, behind: 0 });

      assert.equal((await adapter.fetchRemote()).type, "ok");
      assert.deepEqual(await adapter.aheadBehind(), { ahead: 0, behind: 1 });
      await commitFile(b, "another-local.md", "local\n");
      assert.deepEqual(await adapter.aheadBehind(), { ahead: 1, behind: 1 });
    });
  });

  test("reports the published head and does not fetch", async () => {
    await withRemote(async ({ a, b }) => {
      const adapter = new GitCli(a);
      const commit = git(a, "rev-parse", "HEAD");
      const remote = git(a, "remote", "get-url", "origin");
      assert.deepEqual(await adapter.publishedHead(), { remote, commit });

      await commitFile(b, "published.md", "published\n");
      git(b, "push", "--quiet");
      assert.deepEqual(await adapter.publishedHead(), { remote, commit });
      assert.equal(git(a, "rev-parse", "origin/main"), commit);

      await commitFile(a, "local.md", "local\n");
      assert.equal(await adapter.publishedHead(), null);
    });
  });

  test("returns no published head without a repository or upstream", async () => {
    await withRemote(async ({ outside }) => {
      const local = join(outside, "local");
      git(outside, "init", "--quiet", "--initial-branch=main", local);
      await commitFile(local, "local.md", "local\n");
      assert.equal(await new GitCli(local).publishedHead(), null);

      const notRepository = join(outside, "not-a-repository");
      await mkdir(notRepository);
      assert.equal(await new GitCli(notRepository).publishedHead(), null);
    });
  });

  test("fast-forwards, and reports a diverged branch as rejected", async () => {
    await withRemote(async ({ a, b }) => {
      await commitFile(a, "a.md", "a\n");
      git(a, "push", "--quiet");
      const adapter = new GitCli(b);
      assert.deepEqual(await adapter.fetchRemote(), { type: "ok", changed: true });
      assert.deepEqual(await adapter.pullFastForward(), { type: "ok", changed: true });
      assert.deepEqual(await adapter.pullFastForward(), { type: "ok", changed: false });

      await commitFile(a, "a2.md", "a\n");
      git(a, "push", "--quiet");
      await commitFile(b, "b.md", "b\n");
      await adapter.fetchRemote();
      assert.deepEqual(await adapter.pullFastForward(), { type: "rejected" });
      assert.deepEqual(await adapter.push(), { type: "rejected" });
      assert.deepEqual(await adapter.rebaseOntoUpstream(), { type: "ok", changed: true });
      assert.deepEqual(await adapter.push(), { type: "ok", changed: true });
      assert.deepEqual(await adapter.push(), { type: "ok", changed: false });
      assert.deepEqual(subjects(a, "origin/main").length, 3);
      git(a, "pull", "--quiet");
      assert.deepEqual(subjects(a), ["edit b.md", "edit a2.md", "edit a.md", "start"]);
    });
  });

  test("reports a conflicting rebase and aborts it", async () => {
    await withRemote(async ({ a, b }) => {
      await commitFile(a, "same.md", "from a\n");
      git(a, "push", "--quiet");
      await commitFile(b, "same.md", "from b\n");
      const before = git(b, "rev-parse", "HEAD");
      const adapter = new GitCli(b);
      await adapter.fetchRemote();
      assert.deepEqual(await adapter.rebaseOntoUpstream(), { type: "conflict" });
      assert.deepEqual(await adapter.abortRebase(), { type: "ok", changed: true });
      assert.equal(git(b, "rev-parse", "HEAD"), before);
      assert.equal(git(b, "status", "--porcelain"), "");
    });
  });

  test("reports a remote that cannot be reached", async () => {
    await withRemote(async ({ outside, a }) => {
      git(a, "remote", "set-url", "origin", join(outside, "missing.git"));
      await commitFile(a, "a.md", "a\n");
      const adapter = new GitCli(a);
      assert.equal((await adapter.fetchRemote()).type, "unreachable");
      assert.equal((await adapter.push()).type, "unreachable");
    });
  });

  test("refuses a non-empty clone target without changing it", async () => {
    const outside = await mkdtemp(join(tmpdir(), "logbook-git-"));
    const target = join(outside, "target");
    await mkdir(target);
    await put(join(target, "keep.txt"), "keep\n");
    try {
      assert.deepEqual(await new GitCli(target).clone("unused"), { type: "not-empty" });
      assert.equal(await readFile(join(target, "keep.txt"), "utf8"), "keep\n");

      const empty = join(outside, "empty");
      await mkdir(empty);
      assert.equal((await new GitCli(empty).clone(join(outside, "missing.git"))).type, "unreachable");
      assert.deepEqual(await readdir(empty), []);

      const missing = join(outside, "missing-target");
      assert.equal((await new GitCli(missing).clone(join(outside, "missing.git"))).type, "unreachable");
      assert.equal(existsSync(missing), false);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  test("commits an empty tree and keeps staged files out of the initial commit", async () => {
    await withRemote(async ({ a }) => {
      const before = git(a, "rev-parse", "HEAD");
      await put(join(a, "staged.md"), "staged\n");
      git(a, "add", "staged.md");
      const adapter = new GitCli(a);
      assert.equal((await adapter.commitEmpty("start")).type, "ok");
      assert.equal(git(a, "show", "--format=", "--name-only", "HEAD"), "");
      assert.equal(git(a, "status", "--porcelain"), "A  staged.md");
      assert.deepEqual(await adapter.rollbackInit(), { type: "ok", changed: true });
      assert.equal(git(a, "rev-parse", "HEAD"), before);
      assert.equal(git(a, "status", "--porcelain"), "A  staged.md");
    });
  });

  test("rolls back init after a failed push and preserves a pre-existing repository", async () => {
    const outside = await mkdtemp(join(tmpdir(), "logbook-git-"));
    try {
      const created = join(outside, "created");
      const fresh = new GitCli(created);
      await fresh.init();
      assert.equal((await fresh.setRemote(join(outside, "missing.git"))).type, "ok");
      assert.equal((await fresh.commitEmpty("start")).type, "ok");
      assert.equal((await fresh.pushUpstream()).type, "unreachable");
      assert.deepEqual(await fresh.rollbackInit(), { type: "ok", changed: true });
      assert.equal(existsSync(created), false);

      const existing = join(outside, "existing");
      await mkdir(existing);
      git(existing, "init", "--quiet", "--initial-branch=main");
      const before = new GitCli(existing);
      assert.equal((await before.commitEmpty("start")).type, "ok");
      assert.deepEqual(await before.rollbackInit(), { type: "ok", changed: true });
      assert.equal(await before.isRepository(), true);
      await assert.rejects(before.head(), /volume has no commit/);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  test("rolls back a clone and preserves a pre-existing empty folder", async () => {
    await withRemote(async ({ outside, remote }) => {
      const created = join(outside, "created");
      const fresh = new GitCli(created);
      assert.deepEqual(await fresh.clone(remote), { type: "ok", changed: true });
      assert.deepEqual(await fresh.rollbackClone(), { type: "ok", changed: true });
      assert.equal(existsSync(created), false);

      const existing = join(outside, "existing");
      await mkdir(existing);
      const existingAdapter = new GitCli(existing);
      assert.deepEqual(await existingAdapter.clone(remote), { type: "ok", changed: true });
      assert.deepEqual(await existingAdapter.rollbackClone(), { type: "ok", changed: true });
      assert.equal(existsSync(existing), true);
      assert.deepEqual(await readdir(existing), []);
    });
  });

  test("remote commit probe reports an unreachable remote without throwing", async () => {
    const outside = await mkdtemp(join(tmpdir(), "logbook-git-"));
    try {
      const adapter = new GitCli(join(outside, "volume"), { timeoutSeconds: 1 });
      const result = await adapter.remoteHasCommits(join(outside, "missing.git"));
      assert.equal(result.type, "failed");
      if (result.type === "failed") assert.notEqual(result.message, "");
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  test("follows the time of FETCH_HEAD", async () => {
    await withRemote(async ({ a }) => {
      const adapter = new GitCli(a);
      assert.equal(await adapter.secondsSinceFetch(), null);
      await adapter.fetchRemote();
      assert.ok((await adapter.secondsSinceFetch())! < 5);
      const old = new Date(Date.now() - 120_000);
      await utimes(join(a, ".git", "FETCH_HEAD"), old, old);
      assert.ok((await adapter.secondsSinceFetch())! >= 119);
    });
  });

  test("runs Git without prompts and with BatchMode for SSH", async () => {
    await withRemote(async ({ outside, a }) => {
      const env = new GitCli(a).environment();
      assert.equal(env.GIT_TERMINAL_PROMPT, "0");
      assert.equal(env.GIT_SSH_COMMAND, "ssh -o BatchMode=yes");
      assert.equal(
        new GitCli(a, { env: { ...process.env, GIT_SSH_COMMAND: "my-ssh" } }).environment().GIT_SSH_COMMAND,
        "my-ssh",
      );

      // A fake ssh on the PATH records how Git calls it.
      const bin = join(outside, "bin");
      const log = join(outside, "ssh.log");
      await put(join(bin, "ssh"), `#!/bin/sh\necho "$@" > "${log}"\nexit 1\n`);
      await chmod(join(bin, "ssh"), 0o755);
      git(a, "remote", "set-url", "origin", "ssh://git@example.invalid/x.git");
      const adapter = new GitCli(a, { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
      assert.equal((await adapter.fetchRemote()).type, "unreachable");
      assert.match(await readFile(log, "utf8"), /^-o BatchMode=yes .*example\.invalid/);
    });
  });

  test("stops a command after the timeout", async () => {
    await withRemote(async ({ a }) => {
      git(a, "remote", "set-url", "origin", "ssh://git@example.invalid/x.git");
      const adapter = new GitCli(a, {
        timeoutSeconds: 1,
        env: { ...process.env, GIT_SSH_COMMAND: "sh -c 'sleep 30'" },
      });
      const started = Date.now();
      assert.deepEqual(await adapter.fetchRemote(), { type: "timeout" });
      assert.ok(Date.now() - started < 10_000);
    });
  });

  test("holds the lock in changes/.git with the process ID", async () => {
    await withRemote(async ({ outside }) => {
      const changes = join(outside, "logbook", "changes");
      await mkdir(changes, { recursive: true });
      git(changes, "init", "--quiet");
      const adapter = new GitCli(changes, { lockPollMilliseconds: 20 });
      const path = join(changes, ".git", "logbook.lock");

      const first = await adapter.lock(1);
      assert.equal(first.type, "ok");
      assert.equal((await readFile(path, "utf8")).trim(), String(process.pid));
      const immediate = Date.now();
      assert.deepEqual(await adapter.lock(0), { type: "locked", lock: "changes/.git/logbook.lock" });
      assert.ok(Date.now() - immediate < 250);
      const started = Date.now();
      assert.deepEqual(await adapter.lock(1), { type: "locked", lock: "changes/.git/logbook.lock" });
      assert.ok(Date.now() - started >= 900);
      if (first.type === "ok") await first.release();

      // A lock left by a process that no longer runs is removed and taken.
      const gone = spawnSync(process.execPath, ["-e", ""]).pid!;
      await writeFile(path, `${gone}\n`);
      const second = await adapter.lock(1);
      assert.equal(second.type, "ok");
      assert.equal((await readFile(path, "utf8")).trim(), String(process.pid));
      if (second.type === "ok") await second.release();
      await assert.rejects(readFile(path), { code: "ENOENT" });
    });
  });

  test("rethrows a FETCH_HEAD that cannot be read as anything but missing", async () => {
    await withRemote(async ({ a }) => {
      const path = join(a, ".git", "FETCH_HEAD");
      await symlink(path, path);
      await assert.rejects(new GitCli(a).secondsSinceFetch(), { code: "ELOOP" });
    });
  });

  test("rethrows a lock that cannot be read as anything but missing", async () => {
    await withRemote(async ({ a }) => {
      await mkdir(join(a, ".git", "logbook.lock"));
      await assert.rejects(new GitCli(a, { lockPollMilliseconds: 20 }).lock(1), { code: "EISDIR" });
    });
  });
});
