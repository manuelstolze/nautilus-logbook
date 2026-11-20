#!/usr/bin/env node
// Tags the checked-out commit with `v<version>` from package.json and pushes
// the tag to `origin`, unless the remote already has that tag on any commit.
// The tag-version workflow runs it on every push to main. It is plain
// JavaScript with only `node:` modules, so it runs and is tested without
// GitHub. It fails only when a Git command fails or package.json has no
// version.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

/**
 * Runs Git in the current folder and returns its trimmed standard output.
 * Exits with Git's status when it fails.
 * @param {...string} args
 * @returns {string}
 */
function git(...args) {
  const result = spawnSync("git", args, { encoding: "utf8" });
  if (result.status !== 0) {
    const reason = result.error?.message ?? result.stderr.trim();
    console.error(`tag-version: git ${args.join(" ")} failed: ${reason}`);
    process.exit(result.status || 1);
  }
  return result.stdout.trim();
}

const manifest = JSON.parse(readFileSync("package.json", "utf8"));
const version = manifest.version;
if (typeof version !== "string" || !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/.test(version)) {
  console.error(`tag-version: package.json has no version of the form X.Y.Z, found ${JSON.stringify(version)}`);
  process.exit(1);
}

const tag = `v${version}`;
if (git("ls-remote", "--tags", "origin", `refs/tags/${tag}`) !== "") {
  console.log(`tag-version: ${tag} already exists on origin; nothing to do`);
} else {
  git("tag", tag);
  git("push", "origin", `refs/tags/${tag}`);
  console.log(`tag-version: tagged ${git("rev-parse", "HEAD")} with ${tag} and pushed it`);
}
