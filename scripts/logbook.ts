#!/usr/bin/env node
// The composition root: it wires the adapters to the use cases.

import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseCommand,
  parseSyncSetting,
  readInvocation,
  readText,
  renderCheck,
  renderCloneVolume,
  renderDescribe,
  renderError,
  renderHelp,
  renderInitVolume,
  renderKeyAdd,
  renderKeyChange,
  renderKeyList,
  renderList,
  renderNext,
  renderShow,
  renderShowDocument,
  renderSync,
  renderSyncWarnings,
  renderVersion,
  renderVolumes,
  renderWrite,
  today,
  type ModuleInfo,
  type Output,
} from "../src/adapters/cli.ts";
import { FileStore } from "../src/adapters/file-store.ts";
import { GitCli } from "../src/adapters/git-cli.ts";
import { VolumeRegistryFile } from "../src/adapters/volume-registry.ts";
import { abandon } from "../src/commands/abandon.ts";
import { approve } from "../src/commands/approve.ts";
import { check } from "../src/commands/check.ts";
import { claim } from "../src/commands/claim.ts";
import { done } from "../src/commands/done.ts";
import { addKey } from "../src/commands/key-add.ts";
import { changeRepositoryKey } from "../src/commands/key-change.ts";
import { listKeys } from "../src/commands/key-list.ts";
import { list } from "../src/commands/list.ts";
import { cloneVolume, initVolume, listVolumes } from "../src/commands/volume-admin.ts";
import { createChange } from "../src/commands/new.ts";
import { next } from "../src/commands/next.ts";
import { prerequisites } from "../src/commands/prerequisites.ts";
import { queue, unqueue } from "../src/commands/queue.ts";
import { syncBeforeRead } from "../src/commands/read-sync.ts";
import { record } from "../src/commands/record.ts";
import { release } from "../src/commands/release.ts";
import { show, showDocument } from "../src/commands/show.ts";
import { sync } from "../src/commands/sync-command.ts";
import { writeDocument } from "../src/commands/write.ts";
import type { Volume } from "../src/commands/ports.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The change owner's config folder: `XDG_CONFIG_HOME` when it is absolute, else `$HOME/.config`. */
export function configFolder(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.XDG_CONFIG_HOME;
  if (configured && isAbsolute(configured)) return configured;
  return join(env.HOME || homedir(), ".config");
}

/** The volume registry in the config folder; the install folder only serves the inside-root check. */
export function openRegistry(
  env: NodeJS.ProcessEnv = process.env,
  onCopied?: (file: string) => void,
): VolumeRegistryFile {
  return new VolumeRegistryFile({
    root: ROOT,
    file: join(configFolder(env), "nautilus-logbook", "volumes.toml"),
    legacyFile: join(ROOT, "local", "volumes.toml"),
    ...(onCopied ? { onCopied } : {}),
  });
}

/** The module's name and version from `package.json`, the one place that holds the version. */
export function moduleInfo(): ModuleInfo {
  const { version } = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")) as { version: string };
  return { module: "logbook", version };
}

/** Opens a registered volume: its file store and its Git. */
export function openVolume(name: string, path: string): Volume {
  return { name, store: new FileStore(ROOT, path, name), git: new GitCli(path) };
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const output: Output = {
    stdout: (text) => void process.stdout.write(text),
    stderr: (text) => void process.stderr.write(text),
  };
  const { json, help, version, args } = readInvocation(argv);
  const registry = openRegistry(process.env, (file) =>
    output.stderr(
      `WARNING: copied the volume registry from local/volumes.toml to ${file}; the old file can be deleted\n`,
    ),
  );
  try {
    if (help) return renderHelp(output);
    if (version) return renderVersion(output, json, moduleInfo());
    const command = parseCommand(args);
    if (command.name === "describe") return renderDescribe(output, json, moduleInfo());
    if (command.name === "init") {
      // A relative path resolves against the current directory, as with Git and shell tools.
      const path = resolve(process.cwd(), command.path);
      return renderInitVolume(
        output,
        json,
        await initVolume({ registry, openGit: (path) => new GitCli(path) }, command.volumeName, path, command.remote),
      );
    }
    if (command.name === "clone") {
      const path = resolve(process.cwd(), command.path);
      return renderCloneVolume(
        output,
        json,
        await cloneVolume(
          { registry, openGit: (path) => new GitCli(path) },
          command.volumeName,
          path,
          command.remote,
        ),
      );
    }
    if (command.name === "volumes") {
      const setting = parseSyncSetting(process.env.NAUTILUS_LOGBOOK_SYNC_INTERVAL);
      return renderVolumes(
        output,
        json,
        await listVolumes({ registry, setting, openVolume: (name, path) => openVolume(name, path) }),
      );
    }

    const registrations = await registry.list();
    const ports = {
      rootStore: new FileStore(ROOT, null, null),
      volumes: registrations.map(({ name, path }) => openVolume(name, path)),
    };
    const setting = parseSyncSetting(process.env.NAUTILUS_LOGBOOK_SYNC_INTERVAL);
    switch (command.name) {
      case "list":
      case "show":
      case "next":
      case "key list":
      case "check": {
        const { warnings } = await syncBeforeRead(ports, setting);
        if (command.name === "check") return renderCheck(output, json, await check(ports), warnings);
        renderSyncWarnings(output, warnings);
        if (command.name === "list") {
          return renderList(
            output,
            json,
            await list(ports, { repository: command.repository, status: command.status, volume: command.volume }),
          );
        }
        if (command.name === "next") return renderNext(output, json, await next(ports, command));
        if (command.name === "key list") {
          return renderKeyList(
            output,
            json,
            await listKeys(ports, { repository: command.repository, volume: command.volume }),
          );
        }
        if (command.document !== undefined) {
          return renderShowDocument(output, json, await showDocument(ports, command.changeId, command.document));
        }
        return renderShow(output, json, await show(ports, command.changeId));
      }
      case "new":
        return renderWrite(output, json, await createChange(ports, setting, command));
      case "key add":
        return renderKeyAdd(output, json, await addKey(ports, setting, command));
      case "key change":
        return renderKeyChange(output, json, await changeRepositoryKey(ports, setting, command));
      case "write":
        return renderWrite(
          output,
          json,
          await writeDocument(ports, setting, { ...command, body: await readText(process.stdin) }),
        );
      case "approve":
        return renderWrite(output, json, await approve(ports, setting, { ...command, date: today() }));
      case "done":
        return renderWrite(output, json, await done(ports, setting, command.changeId));
      case "abandon":
        return renderWrite(output, json, await abandon(ports, setting, command));
      case "record":
        return renderWrite(output, json, await record(ports, setting, command));
      case "prerequisites":
        return renderWrite(output, json, await prerequisites(ports, setting, command));
      case "queue":
        return renderWrite(output, json, await queue(ports, setting, command.changeId, command.machine));
      case "unqueue":
        return renderWrite(output, json, await unqueue(ports, setting, command.changeId));
      case "claim":
        return renderWrite(output, json, await claim(ports, setting, command));
      case "release":
        return renderWrite(output, json, await release(ports, setting, command.changeId));
      case "sync":
        return renderSync(output, json, await sync(ports, setting));
    }
  } catch (error) {
    return renderError(output, json, error);
  }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === fileURLToPath(import.meta.url)) {
  void main().then((code) => {
    process.exitCode = code;
  });
}
