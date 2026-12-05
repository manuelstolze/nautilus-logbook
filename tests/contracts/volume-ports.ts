import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { VolumePorts } from "../../src/commands/ports.ts";

// The contract of a one-volume port set, which the test builder and the
// entry point's wiring both pass: the store and Git of a volume describe
// the same folder.

export type VolumePortsSubject = { ports: VolumePorts; close(): Promise<void> };

/** Runs the one-volume contract against the port sets that `open` builds, with or without Git in the volume. */
export function volumePortsContract(
  name: string,
  open: (isGitRepository: boolean) => Promise<VolumePortsSubject>,
): void {
  describe(`one-volume ports contract: ${name}`, () => {
    for (const isGitRepository of [true, false]) {
      test(`the store and Git agree that the volume ${isGitRepository ? "is" : "is not"} a Git repository`, async () => {
        const subject = await open(isGitRepository);
        try {
          const [volume] = subject.ports.volumes;
          assert.equal(subject.ports.volumes.length, 1);
          assert.equal(volume?.name, "private");
          const snapshot = await volume!.store.load();
          assert.deepEqual(snapshot.volumes, [{ name: "private", exists: true, isGitRepository }]);
          assert.equal(await volume!.git.isRepository(), isGitRepository);
          assert.equal((await subject.ports.rootStore.load()).rootExists, true);
        } finally {
          await subject.close();
        }
      });
    }
  });
}
