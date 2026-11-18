import { CHANGES_DIR, CommandError } from "../domain/change.ts";
import type { Snapshot } from "../domain/snapshot.ts";
import { checkLogbook } from "../domain/validation.ts";
import type { ChangeStore, ChangesGit } from "./ports.ts";

// The sync rules shared by the write commands, `sync`, and the reads.

/** How often reads pull, in seconds, or `off` to turn off syncing for every command. */
export type SyncSetting = { type: "interval"; seconds: number } | { type: "off" };
/** What a sync did. Warnings name a remote that could not be reached. */
export type SyncReport = { pulled: boolean; pushed: boolean; warnings: string[] };
/** How a sync treats a remote that cannot be reached: warn and work locally, or fail. */
export type Unreachable = "warn" | "fail";

export const DEFAULT_SYNC_SETTING: SyncSetting = { type: "interval", seconds: 30 };
export const LOCK_TIMEOUT_SECONDS = 10;

type Ports = { store: ChangeStore; git: ChangesGit };
type GitOutcome = Awaited<ReturnType<ChangesGit["fetchRemote"]>>;

export function emptyReport(): SyncReport {
  return { pulled: false, pushed: false, warnings: [] };
}

/** Whether this command syncs: syncing is on and the branch of `changes/` has an upstream. */
export async function syncs(git: ChangesGit, setting: SyncSetting): Promise<boolean> {
  return setting.type !== "off" && (await git.upstream()) !== null;
}

function describe(outcome: GitOutcome): string {
  if (outcome.type === "timeout") return "Git timed out";
  if (outcome.type === "unreachable" || outcome.type === "failed") return outcome.message;
  return outcome.type;
}

/** Handles a remote that cannot be reached. Returns false when the sync should go on. */
function offline(outcome: GitOutcome, report: SyncReport, unreachable: Unreachable, local: string): boolean {
  if (outcome.type !== "unreachable" && outcome.type !== "timeout") return false;
  const message = `cannot reach the remote of ${CHANGES_DIR}/ (${describe(outcome)})`;
  if (unreachable === "fail") throw new CommandError(message);
  report.warnings.push(`${message}; ${local}`);
  return true;
}

/** Checks the Logbook after a rebase and throws a CommandError when the local commits no longer fit it. */
export type RebaseCheck = (snapshot: Snapshot) => void;

/**
 * Rebases the local commits onto the fetched upstream once and checks the
 * result. Stops on a conflict, after aborting the rebase, on errors that the
 * rebase added, and when `verify` throws.
 */
async function rebaseAndCheck({ store, git }: Ports, verify?: RebaseCheck): Promise<void> {
  const before = checkLogbook(await store.load()).errors;
  const rebase = await git.rebaseOntoUpstream();
  if (rebase.type === "conflict") {
    await git.abortRebase();
    throw new CommandError(
      `the local commits in ${CHANGES_DIR}/ conflict with its remote; the rebase was aborted. Resolve it with Git in ${CHANGES_DIR}/`,
    );
  }
  if (rebase.type !== "ok") throw new CommandError(`cannot rebase ${CHANGES_DIR}/ onto its remote: ${describe(rebase)}`);
  const added = checkLogbook(await store.load()).errors.filter((error) => !before.includes(error));
  if (added.length > 0) {
    throw new CommandError(
      [`logbook check fails after rebasing ${CHANGES_DIR}/ onto its remote; nothing was pushed:`, ...added].join("\n"),
    );
  }
  verify?.(await store.load());
}

/** Brings in the remote's commits: a fast-forward, or for a diverged branch one rebase and a check. */
export async function pull(ports: Ports, report: SyncReport, unreachable: Unreachable): Promise<void> {
  const fetched = await ports.git.fetchRemote();
  if (offline(fetched, report, unreachable, "working locally")) return;
  if (fetched.type !== "ok") throw new CommandError(`cannot get the remote of ${CHANGES_DIR}/: ${describe(fetched)}`);
  const forward = await ports.git.pullFastForward();
  if (forward.type === "ok") {
    report.pulled ||= forward.changed;
    return;
  }
  if (forward.type !== "rejected") throw new CommandError(`cannot pull into ${CHANGES_DIR}/: ${describe(forward)}`);
  await rebaseAndCheck(ports);
  report.pulled = true;
}

/**
 * Pushes the local commits. A rejected push is rebased once, checked, also
 * with `verify` when given, and pushed again. It never forces.
 */
export async function push(ports: Ports, report: SyncReport, unreachable: Unreachable, verify?: RebaseCheck): Promise<void> {
  const local = "the commit stays local until a later write or logbook sync pushes it";
  let pushed = await ports.git.push();
  if (offline(pushed, report, unreachable, local)) return;
  if (pushed.type === "rejected") {
    const fetched = await ports.git.fetchRemote();
    if (offline(fetched, report, unreachable, local)) return;
    await rebaseAndCheck(ports, verify);
    report.pulled = true;
    pushed = await ports.git.push();
    if (offline(pushed, report, unreachable, local)) return;
    if (pushed.type === "rejected") {
      throw new CommandError(`the remote of ${CHANGES_DIR}/ rejected the push again; run logbook sync`);
    }
  }
  if (pushed.type !== "ok") throw new CommandError(`cannot push ${CHANGES_DIR}/: ${describe(pushed)}`);
  report.pushed ||= pushed.changed;
}
