#!/usr/bin/env node
// The composition root: it wires the adapters to the use cases.

import { realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseCommand,
  parseSyncSetting,
  readInvocation,
  renderCheck,
  renderError,
  renderHelp,
  renderList,
  renderNext,
  renderShow,
  renderShowDocument,
  renderSyncWarnings,
  renderWrite,
  type Output,
} from "../src/adapters/cli.ts";
import { FileStore } from "../src/adapters/file-store.ts";
import { GitCli } from "../src/adapters/git-cli.ts";
import { check } from "../src/commands/check.ts";
import { list } from "../src/commands/list.ts";
import { createChange } from "../src/commands/new.ts";
import { next } from "../src/commands/next.ts";
import { syncBeforeRead } from "../src/commands/read-sync.ts";
import { show, showDocument } from "../src/commands/show.ts";
import { CommandError } from "../src/domain/change.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

async function main(argv = process.argv.slice(2)): Promise<number> {
  const output: Output = {
    stdout: (text) => void process.stdout.write(text),
    stderr: (text) => void process.stderr.write(text),
  };
  const { json, help, args } = readInvocation(argv);
  if (help) return renderHelp(output);

  const store = new FileStore(ROOT);
  const ports = { store, git: new GitCli(store.changesRoot) };
  try {
    const command = parseCommand(args);
    const setting = parseSyncSetting(process.env.NAUTILUS_LOGBOOK_SYNC_INTERVAL);
    switch (command.name) {
      case "list":
      case "show":
      case "next":
      case "check": {
        const { warnings } = await syncBeforeRead(ports, setting);
        if (command.name === "check") return renderCheck(output, json, await check(ports), warnings);
        renderSyncWarnings(output, warnings);
        if (command.name === "list") {
          return renderList(output, json, await list(ports, { repository: command.repository, status: command.status }));
        }
        if (command.name === "next") return renderNext(output, json, await next(ports, command));
        if (command.document !== undefined) {
          return renderShowDocument(output, json, await showDocument(ports, command.changeId, command.document));
        }
        return renderShow(output, json, await show(ports, command.changeId));
      }
      case "new":
        return renderWrite(output, json, await createChange(ports, setting, command));
    }
  } catch (error) {
    renderError(output, json, error);
    return error instanceof CommandError ? 1 : 2;
  }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === fileURLToPath(import.meta.url)) {
  void main().then((code) => {
    process.exitCode = code;
  });
}
