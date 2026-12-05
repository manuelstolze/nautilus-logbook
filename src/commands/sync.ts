import { CommandError } from "../domain/change.ts";
import { LogbookError } from "../domain/errors.ts";
import type { Snapshot } from "../domain/snapshot.ts";
import { checkLogbook } from "../domain/validation.ts";
import type { ChangesGit, ChangeStore, VolumePorts } from "./ports.ts";
import { loadSnapshot } from "./volume-set.ts";

// The sync rules shared by write commands, `sync`, and reads.

/** How often reads pull, in seconds, or `off` to turn off syncing for every command. */
export type SyncSetting = { type: "interval"; seconds: number } | { type: "off" };
/** What a sync did. Warnings name a volume that could not be reached. */
export type SyncReport = { pulled: boolean; pushed: boolean; warnings: string[] };
/** How a sync treats a remote that cannot be reached: warn and work locally, or fail. */
export type Unreachable = "warn" | "fail";

export const DEFAULT_SYNC_SETTING: SyncSetting = { type: "interval", seconds: 30 };
export const LOCK_TIMEOUT_SECONDS = 10;

type Ports = { store: ChangeStore; git: ChangesGit; volume: string; all: VolumePorts };
type GitOutcome = Awaited<ReturnType<ChangesGit["fetchRemote"]>>;

export function emptyReport(): SyncReport {
  return { pulled: false, pushed: false, warnings: [] };
}

/** Whether this volume syncs: syncing is on and its branch has an upstream. */
export async function syncs(git: ChangesGit, setting: SyncSetting): Promise<boolean> {
  return setting.type !== "off" && (await git.upstream()) !== null;
}

function describe(outcome: GitOutcome): string {
  if (outcome.type === "timeout") return "Git timed out";
  if (outcome.type === "unreachable" || outcome.type === "failed") return outcome.message;
  return outcome.type;
}

function offline(
  outcome: GitOutcome,
  ports: Ports,
  report: SyncReport,
  unreachable: Unreachable,
  local: string,
): boolean {
  if (outcome.type !== "unreachable" && outcome.type !== "timeout") return false;
  const message = `cannot reach the remote of volume '${ports.volume}' (${describe(outcome)})`;
  if (unreachable === "fail") throw new LogbookError("remote-unreachable", message, { volume: ports.volume });
  report.warnings.push(`${message}; ${local}`);
  return true;
}

/** Re-checks all registered volumes after a rebase. */
export type RebaseCheck = (snapshot: Snapshot) => void;

export async function rebaseAndCheck(ports: Ports, verify?: RebaseCheck): Promise<void> {
  const before = checkLogbook(await loadSnapshot(ports.all)).errors;
  const rebase = await ports.git.rebaseOntoUpstream();
  if (rebase.type === "conflict") {
    await ports.git.abortRebase();
    throw new CommandError(
      `the local commits in volume '${ports.volume}' conflict with its remote; the rebase was aborted`,
      "refused",
    );
  }
  if (rebase.type !== "ok")
    throw new CommandError(`cannot rebase volume '${ports.volume}' onto its remote: ${describe(rebase)}`, "external");
  const added = checkLogbook(await loadSnapshot(ports.all)).errors.filter((error) => !before.includes(error));
  if (added.length > 0) {
    throw new CommandError(
      [`logbook check fails after rebasing volume '${ports.volume}'; nothing was pushed:`, ...added].join("\n"),
      "refused",
    );
  }
  verify?.(await loadSnapshot(ports.all));
}

/** Brings in a remote's commits: a fast-forward, or one rebase and a check. */
export async function pull(ports: Ports, report: SyncReport, unreachable: Unreachable): Promise<void> {
  const fetched = await ports.git.fetchRemote();
  if (offline(fetched, ports, report, unreachable, "working locally")) return;
  if (fetched.type !== "ok")
    throw new CommandError(`cannot get the remote of volume '${ports.volume}': ${describe(fetched)}`, "external");
  const forward = await ports.git.pullFastForward();
  if (forward.type === "ok") {
    report.pulled ||= forward.changed;
    return;
  }
  if (forward.type !== "rejected")
    throw new CommandError(`cannot pull into volume '${ports.volume}': ${describe(forward)}`, "external");
  await rebaseAndCheck(ports);
  report.pulled = true;
}

/** Pushes local commits. A rejected push is rebased once, checked, and pushed again. */
export async function push(
  ports: Ports,
  report: SyncReport,
  unreachable: Unreachable,
  verify?: RebaseCheck,
  local = "the commit stays local until a later write or logbook sync pushes it",
): Promise<void> {
  let pushed = await ports.git.push();
  if (offline(pushed, ports, report, unreachable, local)) return;
  if (pushed.type === "rejected") {
    const fetched = await ports.git.fetchRemote();
    if (offline(fetched, ports, report, unreachable, local)) return;
    await rebaseAndCheck(ports, verify);
    report.pulled = true;
    pushed = await ports.git.push();
    if (offline(pushed, ports, report, unreachable, local)) return;
    if (pushed.type === "rejected") {
      throw new LogbookError(
        "push-rejected",
        `the remote of volume '${ports.volume}' rejected the push again; run logbook sync`,
        { volume: ports.volume },
      );
    }
  }
  if (pushed.type !== "ok")
    throw new CommandError(`cannot push volume '${ports.volume}': ${describe(pushed)}`, "external");
  report.pushed ||= pushed.changed;
}
