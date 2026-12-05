import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { FileStore } from "../src/adapters/file-store.ts";
import { changeStoreContract } from "./contracts/change-store.ts";
import { MemoryStore } from "./fakes/memory-store.ts";

// The in-memory fake and the file store pass the same ChangeStore contract.

const TEMPLATES = resolve(import.meta.dirname, "..", "templates");

changeStoreContract("MemoryStore", async () => ({ store: new MemoryStore("private"), close: async () => {} }));

changeStoreContract("FileStore", async () => {
  const outside = await mkdtemp(join(tmpdir(), "logbook-store-contract-"));
  const root = join(outside, "logbook");
  const volume = join(outside, "volume");
  await cp(TEMPLATES, join(root, "templates"), { recursive: true });
  await mkdir(join(volume, ".git"), { recursive: true });
  return { store: new FileStore(root, volume, "private"), close: () => rm(outside, { recursive: true, force: true }) };
});
