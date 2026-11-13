#!/usr/bin/env node
// The composition root: it wires the adapters to the use cases.

import { realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseCommand,
  readInvocation,
  renderCheck,
  renderError,
  renderHelp,
  renderList,
  renderNext,
  renderShow,
  type Output,
} from "../src/adapters/cli.ts";
import { FileStore } from "../src/adapters/file-store.ts";
import { check } from "../src/commands/check.ts";
import { list } from "../src/commands/list.ts";
import { next } from "../src/commands/next.ts";
import { show } from "../src/commands/show.ts";
import { CommandError } from "../src/domain/change.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

async function main(argv = process.argv.slice(2)): Promise<number> {
  const output: Output = {
    stdout: (text) => void process.stdout.write(text),
    stderr: (text) => void process.stderr.write(text),
  };
  const { json, help, args } = readInvocation(argv);
  if (help) return renderHelp(output);

  const ports = { store: new FileStore(ROOT) };
  try {
    const command = parseCommand(args);
    switch (command.name) {
      case "list":
        return renderList(output, json, await list(ports, { repository: command.repository, status: command.status }));
      case "show":
        return renderShow(output, json, await show(ports, command.changeId));
      case "next":
        return renderNext(output, json, await next(ports, command));
      case "check":
        return renderCheck(output, json, await check(ports));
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
