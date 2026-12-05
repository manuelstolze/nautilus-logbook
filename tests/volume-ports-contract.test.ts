import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { FileStore } from "../src/adapters/file-store.ts";
import { openVolume } from "../scripts/logbook.ts";
import { volumePortsContract } from "./contracts/volume-ports.ts";
import { MemoryStore } from "./fakes/memory-store.ts";
import { oneVolume } from "./fakes/volume-ports.ts";
import { git } from "./helpers/git.ts";

// The test builder and the entry point's wiring pass the same one-volume contract.

const ROOT = resolve(import.meta.dirname, "..");

volumePortsContract("oneVolume", async (isGitRepository) => {
  const store = new MemoryStore("private");
  store.changesIsGitRepository = isGitRepository;
  return { ports: oneVolume(store), close: async () => {} };
});

volumePortsContract("openVolume", async (isGitRepository) => {
  const outside = await mkdtemp(join(tmpdir(), "logbook-ports-contract-"));
  const volume = join(outside, "volume");
  await mkdir(volume);
  if (isGitRepository) git(volume, "init", "--quiet");
  return {
    ports: { rootStore: new FileStore(ROOT, null, null), volumes: [openVolume("private", volume)] },
    close: () => rm(outside, { recursive: true, force: true }),
  };
});
