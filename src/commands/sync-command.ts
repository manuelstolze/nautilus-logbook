import type { ChangeStore, ChangesGit } from "./ports.ts";
import { emptyReport, pull, push, type SyncSetting } from "./sync.ts";
import { requireRepository, withLock } from "./write-flow.ts";

export type SyncOutcome = "pulled" | "pushed" | "pulled and pushed" | "nothing to do" | "no remote" | "off";
export type SyncResult = { exitCode: 0; outcome: SyncOutcome; pulled: boolean; pushed: boolean };

/** Pulls and pushes `changes/` now, regardless of the read interval. A remote that cannot be reached is an error. */
export async function sync(ports: { store: ChangeStore; git: ChangesGit }, setting: SyncSetting): Promise<SyncResult> {
  await requireRepository(ports.git);
  return withLock(ports.git, async () => {
    const result = (outcome: SyncOutcome, pulled = false, pushed = false): SyncResult => ({ exitCode: 0, outcome, pulled, pushed });
    if (setting.type === "off") return result("off");
    if ((await ports.git.upstream()) === null) return result("no remote");
    const report = emptyReport();
    await pull(ports, report, "fail");
    await push(ports, report, "fail");
    const { pulled, pushed } = report;
    if (pulled && pushed) return result("pulled and pushed", true, true);
    if (pulled) return result("pulled", true, false);
    if (pushed) return result("pushed", false, true);
    return result("nothing to do");
  });
}
