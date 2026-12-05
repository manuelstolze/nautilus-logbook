import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

// Git for tests: a fixed identity, no user or system configuration, and
// helpers for a bare repository as the remote with clones of it. Importing
// this module sets the environment that the tests and the CLI inherit.

Object.assign(process.env, {
  GIT_AUTHOR_NAME: "Logbook Test",
  GIT_AUTHOR_EMAIL: "logbook@example.com",
  GIT_COMMITTER_NAME: "Logbook Test",
  GIT_COMMITTER_EMAIL: "logbook@example.com",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
});
delete process.env.GIT_DIR;
delete process.env.GIT_WORK_TREE;
delete process.env.GIT_SSH_COMMAND;

/** Runs Git in `cwd` and returns its trimmed standard output. Throws when it fails. */
export function git(cwd: string, ...args: string[]): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, LC_ALL: "C" } });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${result.stderr}`);
  return result.stdout.trim();
}

/** Writes a file and its folders. */
export async function put(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

/** The text of a key record with one open key range from 1. */
export function keyRecordText(key: string): string {
  return `key = "${key}"\n\n[[ranges]]\nkey = "${key}"\nfirst = 1\n`;
}

/**
 * Creates a bare repository with one commit on `main` and returns its path.
 * The commit holds a README and a key record for each repository in `keys`.
 */
export async function bareRemote(
  outside: string,
  name = "remote.git",
  keys: Record<string, string> = {},
): Promise<string> {
  const remote = join(outside, name);
  git(outside, "init", "--quiet", "--bare", "--initial-branch=main", remote);
  const seed = join(outside, "seed");
  git(outside, "clone", "--quiet", remote, seed);
  await put(join(seed, "README.md"), "changes\n");
  for (const [repository, key] of Object.entries(keys))
    await put(join(seed, repository, "repository.toml"), keyRecordText(key));
  git(seed, "add", ".");
  git(seed, "commit", "--quiet", "-m", "start");
  git(seed, "push", "--quiet", "origin", "HEAD:main");
  return remote;
}

/** Clones the remote into `path`, with `main` tracking `origin/main`. */
export function cloneRemote(remote: string, path: string): string {
  git(dirname(path), "clone", "--quiet", "--branch", "main", remote, path);
  return path;
}

/** The commit subjects of a branch, newest first. */
export function subjects(cwd: string, ref = "HEAD"): string[] {
  return git(cwd, "log", "--format=%s", ref).split("\n");
}
