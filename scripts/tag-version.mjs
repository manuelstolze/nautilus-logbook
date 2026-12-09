#!/usr/bin/env node
// Tags the checked-out commit with `v<version>` from package.json and pushes
// the tag to `origin`, unless the remote already has that tag on any commit.
// The tag-version workflow runs it on every push to main. It is plain
// JavaScript with only `node:` modules, so it runs and is tested without
// GitHub. It fails only when a Git command fails or package.json has no
// version.

import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";

/**
 * Prints why a Git command failed and exits with its status.
 * @param {string[]} args
 * @param {import("node:child_process").SpawnSyncReturns<string>} result
 * @returns {never}
 */
function fail(args, result) {
  const reason = result.error?.message ?? result.stderr.trim();
  console.error(`tag-version: git ${args.join(" ")} failed: ${reason}`);
  process.exit(result.status || 1);
}

/**
 * Runs Git in the current folder and returns its trimmed standard output.
 * Exits with Git's status when it fails.
 * @param {...string} args
 * @returns {string}
 */
function git(...args) {
  const result = spawnSync("git", args, { encoding: "utf8" });
  if (result.status !== 0) fail(args, result);
  return result.stdout.trim();
}

const manifest = JSON.parse(readFileSync("package.json", "utf8"));
const version = manifest.version;
if (typeof version !== "string" || !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/.test(version)) {
  console.error(`tag-version: package.json has no semantic version such as 1.2.3, found ${JSON.stringify(version)}`);
  process.exit(1);
}

const tag = `v${version}`;
const onOrigin = () => git("ls-remote", "--tags", "origin", `refs/tags/${tag}`) !== "";
let created = false;
if (onOrigin()) {
  console.log(`tag-version: ${tag} already exists on origin; nothing to do`);
} else {
  git("tag", tag);
  const pushArgs = ["push", "origin", `refs/tags/${tag}`];
  const push = spawnSync("git", pushArgs, { encoding: "utf8" });
  // Runs of two quick pushes to main may race; the one that pushes second
  // finds the tag on origin and changes nothing, as if it had run later.
  if (push.status === 0) {
    created = true;
    console.log(`tag-version: tagged ${git("rev-parse", "HEAD")} with ${tag} and pushed it`);
  } else if (onOrigin()) console.log(`tag-version: ${tag} was pushed to origin meanwhile; nothing to do`);
  else fail(pushArgs, push);
}

if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `created=${created}\ntag=${tag}\n`);
