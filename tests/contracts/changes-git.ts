import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ChangesGit } from "../../src/commands/ports.ts";

// The contract of the ChangesGit port, which the in-memory fake and the Git
// adapter both pass. A clone subject tracks `origin/main` of a remote that
// another clone can add commits to.

export type GitSubject = {
  git: ChangesGit;
  remoteUrl: string;
  /** Changes or adds a file in the volume without committing it. */
  edit(path: string): Promise<void>;
  /** Adds a commit to the remote; a conflicting one changes `notes/a.md`, which `commitLocal` changes too. */
  remoteCommit(conflicting: boolean): Promise<void>;
  /** Makes the remote unreachable. */
  breakRemote(): Promise<void>;
  close(): Promise<void>;
};

export type GitFactory = {
  /** A clone of the remote, in step with it. */
  clone(): Promise<GitSubject>;
  /** An empty folder and empty remote. */
  emptyRemote(): Promise<GitSubject>;
  /** A folder that is not a Git repository yet. */
  plainFolder(): Promise<GitSubject>;
};

/** Runs the ChangesGit contract against the subjects that `factory` creates. */
export function changesGitContract(name: string, factory: GitFactory): void {
  describe(`ChangesGit contract: ${name}`, () => {
    test("a clone is a repository with an upstream, in step with it and never fetched", async () => {
      await using(factory.clone, async ({ git }) => {
        assert.equal(await git.isRepository(), true);
        assert.equal(await git.upstream(), "origin/main");
        assert.deepEqual(await git.aheadBehind(), { ahead: 0, behind: 0 });
        assert.equal(await git.secondsSinceFetch(), null);
      });
    });

    test("clones an empty remote, commits, and pushes with upstream tracking", async () => {
      await using(factory.emptyRemote, async ({ git, remoteUrl }) => {
        assert.deepEqual(await git.remoteHasCommits(remoteUrl), { type: "ok", hasCommits: false });
        assert.deepEqual(await git.clone(remoteUrl), { type: "ok", changed: true });
        assert.equal(await git.isRepository(), true);
        assert.equal(await git.upstream(), "origin/main");
        const initial = await git.commitEmpty("start");
        assert.equal(initial.type, "ok");
        assert.deepEqual(await git.pushUpstream(), { type: "ok", changed: true });
        assert.deepEqual(await git.remoteHasCommits(remoteUrl), { type: "ok", hasCommits: true });
        assert.equal((await git.publishedHead())?.commit, await git.head());
      });
    });

    test("reports commits on a seeded remote", async () => {
      await using(factory.clone, async ({ git, remoteUrl }) => {
        assert.deepEqual(await git.remoteHasCommits(remoteUrl), { type: "ok", hasCommits: true });
      });
    });

    test("sets origin without replacing a different remote", async () => {
      await using(factory.plainFolder, async ({ git, remoteUrl }) => {
        await git.init();
        assert.deepEqual(await git.setRemote(remoteUrl), { type: "ok", changed: true });
        assert.deepEqual(await git.setRemote(remoteUrl), { type: "ok", changed: false });
        assert.deepEqual(await git.setRemote("git@example.test:other.git"), {
          type: "failed",
          message: "origin already points to a different remote",
        });
      });
    });

    test("init makes a plain folder a repository without an upstream", async () => {
      await using(factory.plainFolder, async ({ git }) => {
        assert.equal(await git.isRepository(), false);
        await git.init();
        assert.equal(await git.isRepository(), true);
        assert.equal(await git.upstream(), null);
        assert.equal(await git.aheadBehind(), null);
      });
    });

    test("commits only the given paths, which are then clean", async () => {
      await using(factory.clone, async (subject) => {
        const { git } = subject;
        await subject.edit("notes/a.md");
        await subject.edit("notes/b.md");
        assert.deepEqual(await git.isDirty(["notes/a.md", "notes/b.md"]), ["notes/a.md", "notes/b.md"]);
        const committed = await git.commit(["notes/a.md"], "add a");
        assert.equal(committed.type, "ok");
        assert.deepEqual(await git.isDirty(["notes/a.md", "notes/b.md"]), ["notes/b.md"]);
        if (committed.type === "ok") assert.equal(await git.head(), committed.commit);
        assert.deepEqual(await git.aheadBehind(), { ahead: 1, behind: 0 });
      });
    });

    test("pushes without force and reports whether the push moved the branch", async () => {
      await using(factory.clone, async (subject) => {
        const { git } = subject;
        await commitLocal(subject);
        assert.equal(await git.publishedHead(), null);
        assert.deepEqual(await git.push(), { type: "ok", changed: true });
        assert.deepEqual(await git.aheadBehind(), { ahead: 0, behind: 0 });
        assert.deepEqual(await git.push(), { type: "ok", changed: false });
        assert.equal((await git.publishedHead())?.commit, await git.head());
      });
    });

    test("fetches the remote and fast-forwards to it", async () => {
      await using(factory.clone, async (subject) => {
        const { git } = subject;
        await subject.remoteCommit(false);
        assert.deepEqual(await git.aheadBehind(), { ahead: 0, behind: 0 });
        assert.deepEqual(await git.fetchRemote(), { type: "ok", changed: true });
        assert.ok((await git.secondsSinceFetch())! < 5);
        assert.deepEqual(await git.aheadBehind(), { ahead: 0, behind: 1 });
        assert.deepEqual(await git.pullFastForward(), { type: "ok", changed: true });
        assert.deepEqual(await git.aheadBehind(), { ahead: 0, behind: 0 });
        assert.deepEqual(await git.pullFastForward(), { type: "ok", changed: false });
        assert.deepEqual(await git.fetchRemote(), { type: "ok", changed: false });
      });
    });

    test("rejects a push or a fast-forward when the branch and the remote diverged", async () => {
      await using(factory.clone, async (subject) => {
        const { git } = subject;
        await commitLocal(subject);
        await subject.remoteCommit(false);
        assert.deepEqual(await git.push(), { type: "rejected" });
        await git.fetchRemote();
        assert.deepEqual(await git.pullFastForward(), { type: "rejected" });
        assert.deepEqual(await git.aheadBehind(), { ahead: 1, behind: 1 });
      });
    });

    test("rebases local commits onto the upstream, then pushes them", async () => {
      await using(factory.clone, async (subject) => {
        const { git } = subject;
        await commitLocal(subject);
        await subject.remoteCommit(false);
        await git.fetchRemote();
        assert.equal((await git.rebaseOntoUpstream()).type, "ok");
        assert.deepEqual(await git.aheadBehind(), { ahead: 1, behind: 0 });
        assert.deepEqual(await git.push(), { type: "ok", changed: true });
      });
    });

    test("reports a conflicting rebase and aborts it", async () => {
      await using(factory.clone, async (subject) => {
        const { git } = subject;
        await commitLocal(subject);
        await subject.remoteCommit(true);
        await git.fetchRemote();
        assert.deepEqual(await git.rebaseOntoUpstream(), { type: "conflict" });
        assert.equal((await git.abortRebase()).type, "ok");
        assert.deepEqual(await git.aheadBehind(), { ahead: 1, behind: 1 });
      });
    });

    test("undoes the last commit that was not pushed", async () => {
      await using(factory.clone, async (subject) => {
        const { git } = subject;
        const before = await git.head();
        await commitLocal(subject);
        assert.equal((await git.undoLastCommit()).type, "ok");
        assert.equal(await git.head(), before);
        assert.deepEqual(await git.aheadBehind(), { ahead: 0, behind: 0 });
        assert.deepEqual(await git.isDirty(["notes/a.md"]), []);
      });
    });

    test("holds the lock until it is released", async () => {
      await using(factory.clone, async ({ git }) => {
        const first = await git.lock(0);
        assert.equal(first.type, "ok");
        assert.equal((await git.lock(0)).type, "locked");
        if (first.type === "ok") await first.release();
        const second = await git.lock(0);
        assert.equal(second.type, "ok");
        if (second.type === "ok") await second.release();
      });
    });

    test("reports a remote that cannot be reached", async () => {
      await using(factory.clone, async (subject) => {
        const { git } = subject;
        await subject.breakRemote();
        await commitLocal(subject);
        assert.equal((await git.remoteHasCommits(subject.remoteUrl)).type, "failed");
        assert.equal((await git.fetchRemote()).type, "unreachable");
        assert.equal((await git.push()).type, "unreachable");
      });
    });
  });
}

async function using(open: () => Promise<GitSubject>, run: (subject: GitSubject) => Promise<void>): Promise<void> {
  const subject = await open();
  try {
    await run(subject);
  } finally {
    await subject.close();
  }
}

/** Commits a change to `notes/a.md`. */
async function commitLocal(subject: GitSubject): Promise<void> {
  await subject.edit("notes/a.md");
  assert.equal((await subject.git.commit(["notes/a.md"], "edit a")).type, "ok");
}
