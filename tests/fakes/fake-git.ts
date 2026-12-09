import type { ChangesGit } from "../../src/commands/ports.ts";

type GitOutcome = Awaited<ReturnType<ChangesGit["fetchRemote"]>>;
type CloneOutcome = Awaited<ReturnType<ChangesGit["clone"]>>;
type SetRemoteOutcome = Awaited<ReturnType<ChangesGit["setRemote"]>>;
type OriginOutcome = Awaited<ReturnType<ChangesGit["origin"]>>;
type CommitOutcome = Awaited<ReturnType<ChangesGit["commit"]>>;
type LockOutcome = Awaited<ReturnType<ChangesGit["lock"]>>;

function isPrefix(prefix: string[], history: string[]): boolean {
  return prefix.length <= history.length && prefix.every((commit, index) => history[index] === commit);
}

/**
 * An in-memory Git port for use-case tests. Histories are lists of commit
 * names: `local` is the branch, `tracking` the last fetched upstream, and
 * `remote` the upstream on the remote. Every call is recorded in `calls`.
 */
export class FakeGit implements ChangesGit {
  repository = true;
  upstreamName: string | null = "origin/main";
  remoteUrl = "git@example.test:repo.git";
  originUrl: string | null = "git@example.test:repo.git";
  cloneCreated = false;
  initCreated = false;
  emptyCommitPrevious: { local: string[]; commitCount: number } | null = null;
  originBeforeSet: { originUrl: string | null; remoteUrl: string; upstreamName: string | null } | null = null;
  local = ["base"];
  tracking = ["base"];
  remote = ["base"];
  /** Paths with uncommitted edits. */
  dirty = new Set<string>();
  fetchAge: number | null = null;
  unreachable = false;
  pushUnreachable = false;
  /** How many pushes the remote rejects. Each rejection first adds a commit from another clone to the remote. */
  rejectPushes = 0;
  /** Whether a rebase conflicts. */
  conflict = false;
  /** Whether another process holds the lock. */
  lockHeld = false;
  /** Runs after a successful rebase, for example to change the store as the rebased commits would. */
  onRebase: (() => void) | null = null;
  /** Runs after undoLastCommit, for example to set the store back as Git sets back the commit's files. */
  onUndo: (() => void) | null = null;
  rebaseInProgress = false;
  held = false;
  readonly calls: string[] = [];
  readonly commits: Array<{ id: string; paths: string[]; message: string }> = [];
  private others = 0;

  async isRepository(): Promise<boolean> {
    this.calls.push("isRepository");
    return this.repository;
  }

  async clone(remote: string): Promise<CloneOutcome> {
    this.calls.push("clone");
    if (this.unreachable) return { type: "unreachable", message: "remote not found" };
    this.cloneCreated = true;
    this.repository = true;
    this.originUrl = remote;
    this.remoteUrl = remote;
    this.upstreamName = "origin/main";
    this.local = [...this.remote];
    this.tracking = [...this.remote];
    return { type: "ok", changed: true };
  }

  async rollbackClone(): Promise<GitOutcome> {
    this.calls.push("rollbackClone");
    if (!this.cloneCreated) return { type: "failed", message: "there is no clone to undo" };
    this.cloneCreated = false;
    this.repository = false;
    this.originUrl = null;
    this.upstreamName = null;
    this.local = [];
    this.tracking = [];
    return { type: "ok", changed: true };
  }

  async origin(): Promise<OriginOutcome> {
    this.calls.push("origin");
    return { type: "ok", remote: this.originUrl };
  }

  async setRemote(remote: string): Promise<SetRemoteOutcome> {
    this.calls.push("setRemote");
    if (this.originUrl !== null && this.originUrl !== remote) return { type: "different-origin" };
    const changed = this.originUrl === null;
    if (changed) {
      this.originBeforeSet = {
        originUrl: this.originUrl,
        remoteUrl: this.remoteUrl,
        upstreamName: this.upstreamName,
      };
    }
    this.originUrl = remote;
    this.remoteUrl = remote;
    return { type: "ok", changed };
  }

  async init(): Promise<void> {
    this.calls.push("init");
    this.initCreated = !this.repository;
    this.repository = true;
  }

  async commitEmpty(message: string): Promise<CommitOutcome> {
    const previous = { local: [...this.local], commitCount: this.commits.length };
    const result = await this.commit([], message);
    if (result.type === "ok") this.emptyCommitPrevious = previous;
    return result;
  }

  async rollbackInit(): Promise<GitOutcome> {
    this.calls.push("rollbackInit");
    if (this.initCreated) {
      this.initCreated = false;
      this.repository = false;
      this.upstreamName = null;
      this.originUrl = null;
      this.local = [];
      this.tracking = [];
      this.commits.splice(0);
      this.emptyCommitPrevious = null;
      this.originBeforeSet = null;
      return { type: "ok", changed: true };
    }
    let changed = false;
    if (this.emptyCommitPrevious !== null) {
      this.local = [...this.emptyCommitPrevious.local];
      this.commits.splice(this.emptyCommitPrevious.commitCount);
      this.emptyCommitPrevious = null;
      changed = true;
    }
    if (this.originBeforeSet !== null) {
      this.originUrl = this.originBeforeSet.originUrl;
      this.remoteUrl = this.originBeforeSet.remoteUrl;
      this.upstreamName = this.originBeforeSet.upstreamName;
      this.originBeforeSet = null;
      changed = true;
    }
    return { type: "ok", changed };
  }

  async pushUpstream(): Promise<GitOutcome> {
    this.calls.push("pushUpstream");
    this.upstreamName = "origin/main";
    return this.push();
  }

  async remoteHasCommits(_remote: string): Promise<Awaited<ReturnType<ChangesGit["remoteHasCommits"]>>> {
    this.calls.push("remoteHasCommits");
    if (this.unreachable) return { type: "failed", reason: "unreachable", message: "remote not found" };
    return { type: "ok", hasCommits: this.remote.length > 0 };
  }

  async upstream(): Promise<string | null> {
    this.calls.push("upstream");
    return this.upstreamName;
  }

  async aheadBehind(): Promise<{ ahead: number; behind: number } | null> {
    this.calls.push("aheadBehind");
    if (this.upstreamName === null) return null;
    return {
      ahead: this.local.filter((commit) => !this.tracking.includes(commit)).length,
      behind: this.tracking.filter((commit) => !this.local.includes(commit)).length,
    };
  }

  async isDirty(paths: string[]): Promise<string[]> {
    this.calls.push("isDirty");
    return paths.filter((path) => this.dirty.has(path));
  }

  async secondsSinceFetch(): Promise<number | null> {
    return this.fetchAge;
  }

  async fetchRemote(): Promise<GitOutcome> {
    this.calls.push("fetchRemote");
    if (this.unreachable) return { type: "unreachable", message: "remote not found" };
    const changed = !isPrefix(this.remote, this.tracking) || this.remote.length !== this.tracking.length;
    this.tracking = [...this.remote];
    this.fetchAge = 0;
    return { type: "ok", changed };
  }

  async pullFastForward(): Promise<GitOutcome> {
    this.calls.push("pullFastForward");
    if (isPrefix(this.tracking, this.local)) return { type: "ok", changed: false };
    if (!isPrefix(this.local, this.tracking)) return { type: "rejected" };
    this.local = [...this.tracking];
    return { type: "ok", changed: true };
  }

  async rebaseOntoUpstream(): Promise<GitOutcome> {
    this.calls.push("rebaseOntoUpstream");
    if (this.conflict) {
      this.rebaseInProgress = true;
      return { type: "conflict" };
    }
    const own = this.local.filter((commit) => !this.tracking.includes(commit));
    this.local = [...this.tracking, ...own];
    this.onRebase?.();
    return { type: "ok", changed: true };
  }

  async abortRebase(): Promise<GitOutcome> {
    this.calls.push("abortRebase");
    this.rebaseInProgress = false;
    return { type: "ok", changed: true };
  }

  /** Pushes like Git without force: the remote accepts only a branch that contains its history. */
  async push(): Promise<GitOutcome> {
    this.calls.push("push");
    if (this.unreachable || this.pushUnreachable) return { type: "unreachable", message: "remote not found" };
    if (this.rejectPushes > 0) {
      this.rejectPushes -= 1;
      this.others += 1;
      this.remote.push(`other-${this.others}`);
    }
    if (!isPrefix(this.remote, this.local)) return { type: "rejected" };
    const changed = this.local.length > this.remote.length;
    this.remote = [...this.local];
    this.tracking = [...this.local];
    return { type: "ok", changed };
  }

  async publishedHead(): Promise<{ remote: string; commit: string } | null> {
    this.calls.push("publishedHead");
    if (!this.repository || this.upstreamName === null || !isPrefix(this.local, this.tracking)) return null;
    return { remote: this.remoteUrl, commit: this.local[this.local.length - 1] };
  }

  async head(): Promise<string> {
    return this.local[this.local.length - 1];
  }

  async commit(paths: string[], message: string): Promise<CommitOutcome> {
    this.calls.push("commit");
    const id = `commit-${this.commits.length + 1}`;
    this.commits.push({ id, paths: [...paths], message });
    this.local.push(id);
    for (const path of paths) this.dirty.delete(path);
    return { type: "ok", commit: id };
  }

  async undoLastCommit(): Promise<GitOutcome> {
    this.calls.push("undoLastCommit");
    const last = this.local.pop();
    const index = this.commits.findIndex((commit) => commit.id === last);
    if (index !== -1) this.commits.splice(index, 1);
    this.onUndo?.();
    return { type: "ok", changed: true };
  }

  async lock(timeoutSeconds: number): Promise<LockOutcome> {
    this.calls.push(`lock ${timeoutSeconds}`);
    // Like the lock file, a lock this process holds is not taken a second time.
    if (this.lockHeld || this.held) return { type: "locked", lock: "changes/.git/logbook.lock" };
    this.held = true;
    return {
      type: "ok",
      release: async () => {
        this.calls.push("release");
        this.held = false;
      },
    };
  }
}
