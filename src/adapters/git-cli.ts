import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { ChangesGit } from "../commands/ports.ts";
import { isMissingFile } from "./missing-file.ts";

type GitOutcome = Awaited<ReturnType<ChangesGit["fetchRemote"]>>;
type CloneOutcome = Awaited<ReturnType<ChangesGit["clone"]>>;
type SetRemoteOutcome = Awaited<ReturnType<ChangesGit["setRemote"]>>;
type OriginOutcome = Awaited<ReturnType<ChangesGit["origin"]>>;
type CommitOutcome = Awaited<ReturnType<ChangesGit["commit"]>>;
type RemoteCommitsOutcome = Awaited<ReturnType<ChangesGit["remoteHasCommits"]>>;
type LockOutcome = Awaited<ReturnType<ChangesGit["lock"]>>;
type Run = { status: number | null; stdout: string; stderr: string; timedOut: boolean };

export type GitCliOptions = {
  /** How long a command that reaches the remote may run. */
  timeoutSeconds?: number;
  /** How often a waiting lock looks again. */
  lockPollMilliseconds?: number;
  env?: NodeJS.ProcessEnv;
};

/** A lock file without a process ID yet is treated as stale after this time. */
const EMPTY_LOCK_GRACE_MILLISECONDS = 2000;

function lastLine(text: string): string {
  return text.trim().split("\n").at(-1)?.trim() || "unknown error";
}

function safeLastLine(text: string): string {
  return lastLine(text).replace(/\/\/[^/@\s]+@/g, "//");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function outcomeMessage(outcome: Exclude<GitOutcome, { type: "ok" }>): string {
  return "message" in outcome ? outcome.message : outcome.type;
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ESRCH") return false;
    if (code === "EPERM") return true;
    throw error;
  }
}

/**
 * Git in one volume. Every command uses that volume's Git directory, so Git
 * never falls back to a repository around it.
 * It never prompts, never forces a push, and stops a command that reaches
 * the remote after the timeout.
 */
export class GitCli implements ChangesGit {
  readonly changesRoot: string;
  private readonly timeoutSeconds: number;
  private readonly lockPollMilliseconds: number;
  private readonly env: NodeJS.ProcessEnv;
  private readonly targetExistedAtOpen: boolean;
  private cloneTargetExisted: boolean | null = null;
  private initAttempted = false;
  private originAddedByInit = false;
  private emptyCommitParent: string | null | undefined;

  constructor(changesRoot: string, options: GitCliOptions = {}) {
    this.changesRoot = resolve(changesRoot);
    this.targetExistedAtOpen = existsSync(this.changesRoot);
    this.timeoutSeconds = options.timeoutSeconds ?? 60;
    this.lockPollMilliseconds = options.lockPollMilliseconds ?? 100;
    const env: NodeJS.ProcessEnv = { ...(options.env ?? process.env) };
    for (const name of [
      "GIT_INDEX_FILE",
      "GIT_OBJECT_DIRECTORY",
      "GIT_ALTERNATE_OBJECT_DIRECTORIES",
      "GIT_NAMESPACE",
    ]) {
      delete env[name];
    }
    this.env = {
      ...env,
      GIT_DIR: join(this.changesRoot, ".git"),
      GIT_WORK_TREE: this.changesRoot,
      GIT_TERMINAL_PROMPT: "0",
      GIT_SSH_COMMAND: env.GIT_SSH_COMMAND ?? "ssh -o BatchMode=yes",
      LC_ALL: "C",
    };
  }

  /** The environment Git runs with. */
  environment(): NodeJS.ProcessEnv {
    return { ...this.env };
  }

  private run(args: string[], remote = false): Run {
    if (!existsSync(this.changesRoot)) return { status: null, stdout: "", stderr: "volume not found", timedOut: false };
    const result = spawnSync("git", args, {
      cwd: this.changesRoot,
      env: this.env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: remote ? this.timeoutSeconds * 1000 : undefined,
      killSignal: "SIGKILL",
    });
    const timedOut = (result.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
    const stderr = (result.stderr ?? String(result.error ?? "")).replaceAll(this.changesRoot, "volume");
    return { status: result.status, stdout: result.stdout ?? "", stderr, timedOut };
  }

  private ok(args: string[]): string | null {
    const result = this.run(args);
    return result.status === 0 ? result.stdout.trim() : null;
  }

  private runOutsideRepository(args: string[], remote = false): Run {
    const env = { ...this.env };
    delete env.GIT_DIR;
    delete env.GIT_WORK_TREE;
    const result = spawnSync("git", args, {
      cwd: dirname(this.changesRoot),
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: remote ? this.timeoutSeconds * 1000 : undefined,
      killSignal: "SIGKILL",
    });
    const timedOut = (result.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
    const stderr = safeLastLine(result.stderr ?? String(result.error ?? ""));
    return { status: result.status, stdout: result.stdout ?? "", stderr, timedOut };
  }

  private gitDir(): string | null {
    return this.ok(["rev-parse", "--absolute-git-dir"]);
  }

  /** The remote and the branch on it that the current branch tracks. */
  private tracking(): { remote: string; merge: string } | null {
    const branch = this.ok(["symbolic-ref", "--quiet", "--short", "HEAD"]);
    if (!branch) return null;
    const remote = this.ok(["config", "--get", `branch.${branch}.remote`]);
    const merge = this.ok(["config", "--get", `branch.${branch}.merge`]);
    return remote && merge && remote !== "." ? { remote, merge } : null;
  }

  private hasUpstreamCommit(): boolean {
    return this.ok(["rev-parse", "--verify", "--quiet", "@{upstream}"]) !== null;
  }

  async isRepository(): Promise<boolean> {
    return this.ok(["rev-parse", "--is-inside-work-tree"]) === "true";
  }

  async clone(remote: string): Promise<CloneOutcome> {
    let targetExisted: boolean;
    try {
      const entries = await readdir(this.changesRoot);
      targetExisted = true;
      if (entries.length > 0) return { type: "not-empty" };
    } catch (error) {
      if (!isMissingFile(error)) return { type: "failed", message: errorMessage(error) };
      targetExisted = false;
    }

    this.cloneTargetExisted = targetExisted;
    const result = this.runOutsideRepository(["clone", "--quiet", "--", remote, this.changesRoot], true);
    if (result.status === 0) return { type: "ok", changed: true };
    const failure: CloneOutcome = result.timedOut
      ? { type: "timeout" }
      : { type: "unreachable", message: safeLastLine(result.stderr) };
    const rollback = await this.rollbackClone();
    if (rollback.type !== "ok")
      return { type: "failed", message: `clone failed and cleanup failed: ${outcomeMessage(rollback)}` };
    return failure;
  }

  async rollbackClone(): Promise<GitOutcome> {
    if (this.cloneTargetExisted === null) return { type: "failed", message: "there is no clone to undo" };
    try {
      if (this.cloneTargetExisted) {
        const entries = await readdir(this.changesRoot);
        await Promise.all(entries.map((entry) => rm(join(this.changesRoot, entry), { recursive: true })));
      } else {
        await rm(this.changesRoot, { recursive: true, force: true });
      }
      this.cloneTargetExisted = null;
      return { type: "ok", changed: true };
    } catch (error) {
      return { type: "failed", message: errorMessage(error) };
    }
  }

  async origin(): Promise<OriginOutcome> {
    const remotes = this.run(["remote"]);
    if (remotes.status !== 0) return { type: "failed", message: safeLastLine(remotes.stderr) };
    if (!remotes.stdout.split("\n").includes("origin")) return { type: "ok", remote: null };
    const result = this.run(["remote", "get-url", "origin"]);
    if (result.status !== 0) return { type: "failed", message: safeLastLine(result.stderr) };
    return { type: "ok", remote: result.stdout.trim() };
  }

  async setRemote(remote: string): Promise<SetRemoteOutcome> {
    const current = await this.origin();
    if (current.type === "failed") return current;
    if (current.remote !== null) {
      if (current.remote !== remote) return { type: "different-origin" };
      return { type: "ok", changed: false };
    }
    const result = this.run(["remote", "add", "origin", remote]);
    if (result.status === 0) {
      this.originAddedByInit = true;
      return { type: "ok", changed: true };
    }
    return { type: "failed", message: safeLastLine(result.stderr) };
  }

  async init(): Promise<void> {
    if (existsSync(join(this.changesRoot, ".git"))) throw new Error("volume already contains Git metadata");
    this.initAttempted = true;
    const env = { ...this.env };
    delete env.GIT_DIR;
    delete env.GIT_WORK_TREE;
    const result = spawnSync("git", ["init", "--quiet", this.changesRoot], {
      cwd: dirname(this.changesRoot),
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (result.status !== 0) throw new Error(`cannot initialize Git repository: ${lastLine(result.stderr ?? "")}`);
  }

  async commitEmpty(message: string): Promise<CommitOutcome> {
    const parent = this.ok(["rev-parse", "HEAD"]);
    const result = this.run(["commit", "--quiet", "--allow-empty", "--only", "-m", message]);
    if (result.status !== 0) return { type: "failed", message: safeLastLine(result.stderr || result.stdout) };
    this.emptyCommitParent = parent;
    return { type: "ok", commit: await this.head() };
  }

  async rollbackInit(): Promise<GitOutcome> {
    let changed = false;
    if (this.initAttempted) {
      try {
        await rm(join(this.changesRoot, ".git"), { recursive: true, force: true });
        if (!this.targetExistedAtOpen) {
          const entries = await readdir(this.changesRoot).catch((error: unknown) => {
            if (isMissingFile(error)) return [];
            throw error;
          });
          if (entries.length === 0) await rm(this.changesRoot, { recursive: true });
        }
        this.initAttempted = false;
        this.originAddedByInit = false;
        this.emptyCommitParent = undefined;
        return { type: "ok", changed: true };
      } catch (error) {
        return { type: "failed", message: errorMessage(error) };
      }
    }

    if (this.emptyCommitParent !== undefined) {
      if (this.emptyCommitParent === null) {
        const branch = this.ok(["symbolic-ref", "--quiet", "HEAD"]);
        if (branch === null) return { type: "failed", message: "cannot find the branch of the initial commit" };
        const remove = this.run(["update-ref", "-d", branch]);
        if (remove.status !== 0) return { type: "failed", message: safeLastLine(remove.stderr) };
      } else {
        const undo = await this.undoLastCommit();
        if (undo.type !== "ok") return undo;
      }
      this.emptyCommitParent = undefined;
      changed = true;
    }
    if (this.originAddedByInit) {
      const remove = this.run(["remote", "remove", "origin"]);
      if (remove.status !== 0) return { type: "failed", message: safeLastLine(remove.stderr) };
      this.originAddedByInit = false;
      changed = true;
    }
    return { type: "ok", changed };
  }

  async pushUpstream(): Promise<GitOutcome> {
    const result = this.run(["push", "--porcelain", "--set-upstream", "origin", "HEAD"], true);
    if (result.timedOut) return { type: "timeout" };
    if (result.status === 0) return { type: "ok", changed: true };
    if (/^!/m.test(result.stdout)) return { type: "rejected" };
    return { type: "unreachable", message: safeLastLine(result.stderr) };
  }

  async remoteHasCommits(remote: string): Promise<RemoteCommitsOutcome> {
    const result = this.runOutsideRepository(["ls-remote", "--heads", "--tags", "--", remote], true);
    if (result.timedOut)
      return { type: "failed", reason: "timeout", message: "checking the remote timed out" };
    if (result.status !== 0)
      return { type: "failed", reason: "unreachable", message: safeLastLine(result.stderr) };
    const lines = result.stdout.trim() === "" ? [] : result.stdout.trim().split("\n");
    if (lines.some((line) => !/^[0-9a-f]{40,64}\trefs\/(heads|tags)\//.test(line))) {
      return { type: "failed", reason: "invalid-output", message: "git ls-remote returned invalid refs" };
    }
    return { type: "ok", hasCommits: lines.length > 0 };
  }

  async upstream(): Promise<string | null> {
    const tracking = this.tracking();
    return tracking && `${tracking.remote}/${tracking.merge.replace(/^refs\/heads\//, "")}`;
  }

  async aheadBehind(): Promise<{ ahead: number; behind: number } | null> {
    if (this.tracking() === null) return null;
    const result = this.run(["rev-list", "--left-right", "--count", "HEAD...@{upstream}"]);
    if (result.status !== 0) throw new Error(`git rev-list failed in this volume: ${lastLine(result.stderr)}`);
    const counts = result.stdout.trim().split(/\s+/).map(Number);
    if (counts.length !== 2 || counts.some((count) => !Number.isInteger(count))) {
      throw new Error("git rev-list returned invalid ahead/behind counts");
    }
    return { ahead: counts[0], behind: counts[1] };
  }

  async isDirty(paths: string[]): Promise<string[]> {
    if (paths.length === 0) return [];
    const result = this.run(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", ...paths]);
    if (result.status !== 0) throw new Error(`git status failed in this volume: ${lastLine(result.stderr)}`);
    const dirty = new Set(
      result.stdout
        .split("\0")
        .filter((entry) => entry.length > 3)
        .map((entry) => entry.slice(3)),
    );
    return paths.filter((path) => dirty.has(path));
  }

  async secondsSinceFetch(): Promise<number | null> {
    const gitDir = this.gitDir();
    if (gitDir === null) return null;
    try {
      return Math.max(0, (Date.now() - statSync(join(gitDir, "FETCH_HEAD")).mtimeMs) / 1000);
    } catch (error) {
      if (isMissingFile(error)) return null;
      throw error;
    }
  }

  async fetchRemote(): Promise<GitOutcome> {
    const tracking = this.tracking();
    if (tracking === null) return { type: "failed", message: "the current branch has no upstream" };
    const before = this.ok(["rev-parse", "--verify", "--quiet", "@{upstream}"]);
    const result = this.run(["fetch", "--quiet", tracking.remote], true);
    if (result.timedOut) return { type: "timeout" };
    if (result.status !== 0) return { type: "unreachable", message: lastLine(result.stderr) };
    return { type: "ok", changed: this.ok(["rev-parse", "--verify", "--quiet", "@{upstream}"]) !== before };
  }

  async pullFastForward(): Promise<GitOutcome> {
    if (!this.hasUpstreamCommit()) return { type: "ok", changed: false };
    const before = this.ok(["rev-parse", "--verify", "--quiet", "HEAD"]);
    const result = this.run(["merge", "--ff-only", "--quiet", "@{upstream}"]);
    if (result.status === 0) return { type: "ok", changed: this.ok(["rev-parse", "HEAD"]) !== before };
    const ancestor = (from: string, to: string) => this.run(["merge-base", "--is-ancestor", from, to]).status === 0;
    if (before !== null && !ancestor("HEAD", "@{upstream}") && !ancestor("@{upstream}", "HEAD"))
      return { type: "rejected" };
    return { type: "failed", message: lastLine(result.stderr) };
  }

  async rebaseOntoUpstream(): Promise<GitOutcome> {
    const result = this.run(["rebase", "--quiet", "@{upstream}"]);
    if (result.status === 0) return { type: "ok", changed: true };
    const gitDir = this.gitDir();
    if (gitDir && (existsSync(join(gitDir, "rebase-merge")) || existsSync(join(gitDir, "rebase-apply"))))
      return { type: "conflict" };
    return { type: "failed", message: lastLine(result.stderr) };
  }

  async abortRebase(): Promise<GitOutcome> {
    const result = this.run(["rebase", "--abort"]);
    return result.status === 0 ? { type: "ok", changed: true } : { type: "failed", message: lastLine(result.stderr) };
  }

  async push(): Promise<GitOutcome> {
    const tracking = this.tracking();
    if (tracking === null) return { type: "failed", message: "the current branch has no upstream" };
    if (this.ok(["rev-parse", "--verify", "--quiet", "HEAD"]) === null) return { type: "ok", changed: false };
    if (this.hasUpstreamCommit() && this.ok(["rev-list", "--count", "@{upstream}..HEAD"]) === "0") {
      return { type: "ok", changed: false };
    }
    const result = this.run(["push", "--porcelain", tracking.remote, `HEAD:${tracking.merge}`], true);
    if (result.timedOut) return { type: "timeout" };
    if (result.status === 0) return { type: "ok", changed: true };
    if (/^!/m.test(result.stdout)) return { type: "rejected" };
    return { type: "unreachable", message: lastLine(result.stderr) };
  }

  async publishedHead(): Promise<{ remote: string; commit: string } | null> {
    const tracking = this.tracking();
    if (tracking === null) return null;
    const remote = this.ok(["remote", "get-url", tracking.remote]);
    const commit = this.ok(["rev-parse", "HEAD"]);
    if (remote === null || commit === null) return null;
    if (this.run(["merge-base", "--is-ancestor", "HEAD", "@{upstream}"]).status !== 0) return null;
    return { remote, commit };
  }

  async head(): Promise<string> {
    const head = this.ok(["rev-parse", "HEAD"]);
    if (head === null) throw new Error("volume has no commit");
    return head;
  }

  async commit(paths: string[], message: string): Promise<CommitOutcome> {
    const add = this.run(["add", "--", ...paths]);
    const result = add.status === 0 ? this.run(["commit", "--quiet", "-m", message, "--", ...paths]) : add;
    if (result.status !== 0) {
      this.run(["reset", "--quiet", "--", ...paths]);
      return { type: "failed", message: lastLine(result.stderr || result.stdout) };
    }
    return { type: "ok", commit: await this.head() };
  }

  async undoLastCommit(): Promise<GitOutcome> {
    const changed = this.run(["diff-tree", "--no-commit-id", "--name-only", "-r", "-z", "HEAD"]);
    if (changed.status !== 0) return { type: "failed", message: lastLine(changed.stderr) };
    const reset = this.run(["reset", "--quiet", "--soft", "HEAD~1"]);
    if (reset.status !== 0) return { type: "failed", message: lastLine(reset.stderr) };
    const paths = changed.stdout.split("\0").filter((path) => path.length > 0);
    const existing: string[] = [];
    const added: string[] = [];
    for (const path of paths) {
      const inParent = this.run(["cat-file", "-e", `HEAD:${path}`]);
      (inParent.status === 0 ? existing : added).push(path);
    }
    if (existing.length > 0) {
      const restore = this.run(["restore", "--staged", "--worktree", "--source=HEAD", "--", ...existing]);
      if (restore.status !== 0) return { type: "failed", message: lastLine(restore.stderr) };
    }
    if (added.length > 0) {
      const remove = this.run(["rm", "--cached", "--quiet", "--force", "--", ...added]);
      if (remove.status !== 0) return { type: "failed", message: lastLine(remove.stderr) };
      for (const path of added) {
        try {
          unlinkSync(join(this.changesRoot, path));
        } catch (error) {
          if (!isMissingFile(error)) {
            return { type: "failed", message: lastLine(String((error as Error).message ?? error)) };
          }
        }
      }
    }
    return { type: "ok", changed: true };
  }

  async lock(timeoutSeconds: number): Promise<LockOutcome> {
    const gitDir = this.gitDir();
    if (gitDir === null) throw new Error("volume is not a Git repository");
    const path = join(gitDir, "logbook.lock");
    const label = relative(dirname(realpathSync(this.changesRoot)), path);
    const deadline = Date.now() + timeoutSeconds * 1000;
    const pid = String(process.pid);
    for (;;) {
      try {
        writeFileSync(path, `${pid}\n`, { flag: "wx" });
        return {
          type: "ok",
          release: async () => {
            try {
              if (readFileSync(path, "utf8").trim() === pid) unlinkSync(path);
            } catch (error) {
              // The lock is already gone.
              if (!isMissingFile(error)) throw error;
            }
          },
        };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      if (this.isStale(path)) {
        try {
          unlinkSync(path);
        } catch (error) {
          // Another process removed it first.
          if (!isMissingFile(error)) throw error;
        }
        continue;
      }
      if (Date.now() >= deadline) return { type: "locked", lock: label };
      await sleep(this.lockPollMilliseconds);
    }
  }

  /** Whether a lock file belongs to a process that no longer runs. */
  private isStale(path: string): boolean {
    try {
      const owner = Number.parseInt(readFileSync(path, "utf8").trim(), 10);
      if (Number.isInteger(owner) && owner > 0) return !isRunning(owner);
      return Date.now() - statSync(path).mtimeMs > EMPTY_LOCK_GRACE_MILLISECONDS;
    } catch (error) {
      // The lock was released meanwhile, so it is not stale.
      if (isMissingFile(error)) return false;
      throw error;
    }
  }
}
