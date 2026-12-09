import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, test } from "node:test";
import { bareRemote, cloneRemote, git, put } from "./helpers/git.ts";

// scripts/tag-version.mjs against a clone of a local bare remote, as the
// tag-version workflow runs it after a checkout of main.

const SCRIPT = resolve(import.meta.dirname, "../scripts/tag-version.mjs");

type Setup = { remote: string; clone: string };

async function withClone(run: (setup: Setup) => Promise<void>): Promise<void> {
  const outside = await mkdtemp(join(tmpdir(), "logbook-tag-"));
  try {
    const remote = await bareRemote(outside);
    await run({ remote, clone: cloneRemote(remote, join(outside, "clone")) });
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
}

/** Commits a package.json with `version` and pushes it to main. Returns the commit. */
async function release(clone: string, version: string): Promise<string> {
  await put(join(clone, "package.json"), `${JSON.stringify({ name: "example", version }, null, 2)}\n`);
  git(clone, "add", "package.json");
  git(clone, "commit", "--quiet", "--allow-empty", "-m", `release ${version}`);
  git(clone, "push", "--quiet", "origin", "HEAD:main");
  return git(clone, "rev-parse", "HEAD");
}

function tagVersion(clone: string, outputPath?: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, LC_ALL: "C" };
  delete env.GITHUB_OUTPUT;
  if (outputPath) env.GITHUB_OUTPUT = outputPath;
  return spawnSync(process.execPath, [SCRIPT], { cwd: clone, encoding: "utf8", env });
}

/** Installs a pre-receive hook with the shell `body` in the bare remote. */
async function hook(remote: string, body: string): Promise<void> {
  const path = join(remote, "hooks/pre-receive");
  await put(path, `#!/bin/sh\n${body}`);
  await chmod(path, 0o755);
}

/** The remote's tags as `<commit> <ref>` lines. */
function remoteTags(remote: string): string {
  return git(remote, "for-each-ref", "--format=%(objectname) %(refname)", "refs/tags");
}

describe("tag-version script", () => {
  test("creates and pushes v<version> on HEAD when the remote has no such tag", async () => {
    await withClone(async ({ remote, clone }) => {
      const head = await release(clone, "1.2.3");
      const outputPath = join(clone, "github-output");
      const result = tagVersion(clone, outputPath);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(remoteTags(remote), `${head} refs/tags/v1.2.3`);
      assert.match(result.stdout, new RegExp(`tagged ${head} with v1\\.2\\.3`));
      assert.equal(await readFile(outputPath, "utf8"), "created=true\ntag=v1.2.3\n");
    });
  });

  test("changes nothing and succeeds when v<version> is already on HEAD", async () => {
    await withClone(async ({ remote, clone }) => {
      await release(clone, "1.2.3");
      git(clone, "tag", "v1.2.3");
      git(clone, "push", "--quiet", "origin", "v1.2.3");
      const before = remoteTags(remote);
      const outputPath = join(clone, "github-output");
      const result = tagVersion(clone, outputPath);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(remoteTags(remote), before);
      assert.match(result.stdout, /v1\.2\.3 already exists on origin/);
      assert.equal(await readFile(outputPath, "utf8"), "created=false\ntag=v1.2.3\n");
    });
  });

  test("changes nothing and succeeds when v<version> is on another commit", async () => {
    await withClone(async ({ remote, clone }) => {
      const tagged = await release(clone, "1.2.3");
      git(clone, "tag", "v1.2.3");
      git(clone, "push", "--quiet", "origin", "v1.2.3");
      git(clone, "tag", "--delete", "v1.2.3");
      await put(join(clone, "README.md"), "fix\n");
      git(clone, "commit", "--quiet", "-am", "fix without a new version");
      git(clone, "push", "--quiet", "origin", "HEAD:main");
      const before = remoteTags(remote);
      const result = tagVersion(clone);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(remoteTags(remote), before);
      assert.equal(before, `${tagged} refs/tags/v1.2.3`);
      assert.equal(git(clone, "tag", "--list"), "");
    });
  });

  test("succeeds without a change when another run pushes v<version> first", async () => {
    await withClone(async ({ remote, clone }) => {
      const first = await release(clone, "1.2.3");
      await release(clone, "1.2.3");
      // The remote takes the other run's tag and refuses this run's push.
      await hook(remote, `env -u GIT_QUARANTINE_PATH git update-ref refs/tags/v1.2.3 ${first}\nexit 1\n`);
      const outputPath = join(clone, "github-output");
      const result = tagVersion(clone, outputPath);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(remoteTags(remote), `${first} refs/tags/v1.2.3`);
      assert.match(result.stdout, /v1\.2\.3 was pushed to origin meanwhile/);
      assert.equal(await readFile(outputPath, "utf8"), "created=false\ntag=v1.2.3\n");
    });
  });

  test("does not write an output file when GITHUB_OUTPUT is unset", async () => {
    await withClone(async ({ remote, clone }) => {
      await release(clone, "1.2.3");
      const outputPath = join(clone, "github-output");
      const result = tagVersion(clone);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /tagged .* with v1\.2\.3 and pushed it/);
      await assert.rejects(readFile(outputPath), { code: "ENOENT" });
      assert.equal(remoteTags(remote), `${git(clone, "rev-parse", "HEAD")} refs/tags/v1.2.3`);
    });
  });

  test("fails when the remote refuses the tag", async () => {
    await withClone(async ({ remote, clone }) => {
      await release(clone, "1.2.3");
      await hook(remote, "exit 1\n");
      const result = tagVersion(clone);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /tag-version: git push origin refs\/tags\/v1\.2\.3 failed/);
      assert.equal(remoteTags(remote), "");
    });
  });

  test("fails without a version in package.json", async () => {
    await withClone(async ({ remote, clone }) => {
      await release(clone, "");
      const result = tagVersion(clone);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /package\.json has no semantic version such as 1\.2\.3/);
      assert.equal(remoteTags(remote), "");
    });
  });

  test("fails when a Git command fails", async () => {
    await withClone(async ({ remote, clone }) => {
      await release(clone, "1.2.3");
      git(clone, "remote", "remove", "origin");
      const result = tagVersion(clone);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /tag-version: git ls-remote/);
      assert.equal(remoteTags(remote), "");
    });
  });
});
