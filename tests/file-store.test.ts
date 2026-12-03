import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { FileStore } from "../src/adapters/file-store.ts";
import { documentText } from "./fakes/memory-store.ts";
import { put } from "./helpers/git.ts";

// The file store reads key records into the snapshot and writes them next to change folders.

const RECORD = 'key = "ABC"\n\n[[ranges]]\nkey = "ABC"\nfirst = 1\n';

async function withVolume(run: (store: FileStore, volume: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "logbook-file-store-"));
  try {
    const volume = join(root, "local", "volumes", "v");
    await put(join(volume, ".keep"), "");
    await run(new FileStore(root, volume, "v"), volume);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe("key records in the file store", () => {
  test("loads a key record and does not list repository.toml as a repository or change", async () => {
    await withVolume(async (store, volume) => {
      await put(join(volume, "demo", "repository.toml"), RECORD);
      await put(join(volume, "demo", "ABC-0001-x", "spec.md"), documentText("status: draft"));
      await put(join(volume, "repository.toml"), RECORD);
      const { repositories } = await store.load();
      assert.deepEqual(repositories.map((repository) => repository.name), ["demo"]);
      assert.deepEqual(repositories[0].keyRecord, { key: "ABC", ranges: [{ key: "ABC", first: 1 }] });
      assert.equal(repositories[0].keyRecordError, undefined);
      assert.deepEqual(repositories[0].changes.map((change) => change.name), ["ABC-0001-x"]);
    });
  });

  test("gives a record error for a malformed file and nothing for a folder without one", async () => {
    await withVolume(async (store, volume) => {
      await put(join(volume, "bad", "repository.toml"), "key: ABC\n");
      await put(join(volume, "plain", "ABC-0001-x", "spec.md"), documentText("status: draft"));
      const [bad, plain] = (await store.load()).repositories;
      assert.equal(bad.keyRecordError, "unknown syntax on line 1: key: ABC");
      assert.equal(bad.keyRecord, undefined);
      assert.equal("keyRecord" in plain || "keyRecordError" in plain, false);
    });
  });

  test("writes a record for a missing repository, returns its path, and restore removes both", async () => {
    await withVolume(async (store, volume) => {
      assert.equal(await store.writeKeyRecord("demo", RECORD), "demo/repository.toml");
      assert.equal(await readFile(join(volume, "demo", "repository.toml"), "utf8"), RECORD);
      await store.restore([{ path: "demo/repository.toml", text: null }]);
      assert.equal(existsSync(join(volume, "demo")), false);
    });
  });

  test("refuses key record paths outside a repository folder and non-document files as documents", async () => {
    await withVolume(async (store) => {
      await assert.rejects(store.writeKeyRecord("../x", RECORD), /not a key record path/);
      await assert.rejects(store.writeDocuments([{ path: "demo/repository.toml", text: RECORD }]), /not a document path/);
      await assert.rejects(store.writeDocuments([{ path: "demo/ABC-0001-x/notes.txt", text: "x" }]), /not a document path/);
    });
  });
});
