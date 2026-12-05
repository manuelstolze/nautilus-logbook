import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ChangeStore } from "../../src/commands/ports.ts";
import { DOCUMENTS } from "../../src/domain/change.ts";

// The contract of the ChangeStore port, which the in-memory fake and the
// file store both pass. Each subject is one empty volume named "private".

export type ChangeStoreSubject = { store: ChangeStore; close(): Promise<void> };

/** Runs the ChangeStore contract against the subjects that `open` creates. */
export function changeStoreContract(name: string, open: () => Promise<ChangeStoreSubject>): void {
  describe(`ChangeStore contract: ${name}`, () => {
    test("lists an empty volume by name, with no repositories", async () => {
      await using(open, async (store) => {
        const snapshot = await store.load();
        assert.equal(snapshot.rootExists, true);
        assert.deepEqual(snapshot.volumes, [{ name: "private", exists: true, isGitRepository: true }]);
        assert.deepEqual(snapshot.repositories, []);
      });
    });

    test("reads a draft template for each document", async () => {
      await using(open, async (store) => {
        for (const kind of DOCUMENTS) assert.match(await store.readTemplate(kind), /^---\nstatus: draft\n---\n/);
      });
    });

    test("writes documents into a new change folder and reads them back", async () => {
      await using(open, async (store) => {
        await store.writeDocuments([
          { path: `${FOLDER}/spec.md`, text: SPEC },
          { path: `${FOLDER}/plan.md`, text: PLAN },
        ]);
        assert.deepEqual((await store.load()).repositories, [
          {
            volume: "private",
            name: "demo",
            changes: [
              {
                name: "ABC-0001-x",
                entries: [
                  { name: "plan.md", isFile: true },
                  { name: "spec.md", isFile: true },
                ],
                documents: {
                  spec: { type: "text", text: SPEC },
                  plan: { type: "text", text: PLAN },
                  tasks: { type: "missing" },
                },
              },
            ],
          },
        ]);
      });
    });

    test("writes a key record, returns its path, and parses it on load", async () => {
      await using(open, async (store) => {
        assert.equal(await store.writeKeyRecord("demo", RECORD), "demo/repository.toml");
        assert.deepEqual((await store.load()).repositories, [
          {
            volume: "private",
            name: "demo",
            changes: [],
            keyRecord: { key: "ABC", ranges: [{ key: "ABC", first: 1 }] },
          },
        ]);
      });
    });

    test("reports a malformed key record as an error", async () => {
      await using(open, async (store) => {
        await store.writeKeyRecord("demo", "key = 1\n");
        const [repository] = (await store.load()).repositories;
        assert.equal(repository?.keyRecord, undefined);
        assert.equal(typeof repository?.keyRecordError, "string");
      });
    });

    test("restores the previous text of a document", async () => {
      await using(open, async (store) => {
        await store.writeDocuments([{ path: `${FOLDER}/spec.md`, text: SPEC }]);
        await store.writeDocuments([{ path: `${FOLDER}/spec.md`, text: PLAN }]);
        await store.restore([{ path: `${FOLDER}/spec.md`, text: SPEC }]);
        const [repository] = (await store.load()).repositories;
        assert.deepEqual(repository?.changes[0]?.documents.spec, { type: "text", text: SPEC });
      });
    });

    test("restore removes new files and the folders they leave empty", async () => {
      await using(open, async (store) => {
        await store.writeDocuments([{ path: `${FOLDER}/spec.md`, text: SPEC }]);
        await store.restore([{ path: `${FOLDER}/spec.md`, text: null }]);
        assert.deepEqual((await store.load()).repositories, []);
        await store.writeKeyRecord("demo", RECORD);
        await store.restore([{ path: "demo/repository.toml", text: null }]);
        assert.deepEqual((await store.load()).repositories, []);
      });
    });

    test("refuses to write a file that is not a document", async () => {
      await using(open, async (store) => {
        await assert.rejects(store.writeDocuments([{ path: `${FOLDER}/notes.txt`, text: "x" }]), /not a document path/);
      });
    });
  });
}

const FOLDER = "demo/ABC-0001-x";
const SPEC = "---\nstatus: draft\n---\n\n# Specification: X\n";
const PLAN = "---\nstatus: draft\n---\n\n# Plan: X\n";
const RECORD = 'key = "ABC"\n\n[[ranges]]\nkey = "ABC"\nfirst = 1\n';

async function using(
  open: () => Promise<ChangeStoreSubject>,
  run: (store: ChangeStore) => Promise<void>,
): Promise<void> {
  const subject = await open();
  try {
    await run(subject.store);
  } finally {
    await subject.close();
  }
}
