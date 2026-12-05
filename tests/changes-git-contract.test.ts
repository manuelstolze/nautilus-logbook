import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GitCli } from "../src/adapters/git-cli.ts";
import { changesGitContract, type GitSubject } from "./contracts/changes-git.ts";
import { FakeGit } from "./fakes/fake-git.ts";
import { bareRemote, cloneRemote, git, put } from "./helpers/git.ts";

// The in-memory fake and the Git adapter pass the same ChangesGit contract.

changesGitContract("FakeGit", {
  clone: async () => fakeSubject(new FakeGit()),
  plainFolder: async () => {
    const fake = new FakeGit();
    fake.repository = false;
    fake.upstreamName = null;
    return fakeSubject(fake);
  },
});

changesGitContract("GitCli", {
  clone: async () => {
    const outside = await mkdtemp(join(tmpdir(), "logbook-git-contract-"));
    const remote = await bareRemote(outside);
    const volume = cloneRemote(remote, join(outside, "volume"));
    const other = cloneRemote(remote, join(outside, "other"));
    let edits = 0;
    return {
      git: new GitCli(volume, { lockPollMilliseconds: 20 }),
      edit: async (path) => put(join(volume, path), `edit ${(edits += 1)}\n`),
      remoteCommit: async (conflicting) => {
        const path = conflicting ? "notes/a.md" : "notes/other.md";
        await put(join(other, path), "remote\n");
        git(other, "add", path);
        git(other, "commit", "--quiet", "-m", `remote ${path}`);
        git(other, "push", "--quiet", "origin", "HEAD:main");
      },
      breakRemote: async () => void git(volume, "remote", "set-url", "origin", join(outside, "missing.git")),
      close: () => rm(outside, { recursive: true, force: true }),
    };
  },
  plainFolder: async () => {
    const outside = await mkdtemp(join(tmpdir(), "logbook-git-contract-"));
    const volume = join(outside, "volume");
    await mkdir(volume);
    return {
      git: new GitCli(volume),
      edit: async (path) => put(join(volume, path), "edit\n"),
      remoteCommit: async () => {
        throw new Error("a plain folder has no remote");
      },
      breakRemote: async () => {},
      close: () => rm(outside, { recursive: true, force: true }),
    };
  },
});

function fakeSubject(fake: FakeGit): GitSubject {
  let remoteCommits = 0;
  return {
    git: fake,
    edit: async (path) => void fake.dirty.add(path),
    remoteCommit: async (conflicting) => {
      fake.remote.push(`remote-${(remoteCommits += 1)}`);
      if (conflicting) fake.conflict = true;
    },
    breakRemote: async () => {
      fake.unreachable = true;
    },
    close: async () => {},
  };
}
