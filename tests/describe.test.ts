import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { describe, test } from "node:test";
import { COMMANDS, describeModule, helpText } from "../src/adapters/cli.ts";
import { TICKET } from "../src/domain/change.ts";
import { ERROR_CODES } from "../src/domain/errors.ts";

const PROJECT_ROOT = resolve(import.meta.dirname, "..");
const SCRIPT = join(PROJECT_ROOT, "scripts", "logbook.ts");
const R6_CODES = [
  "change-not-found",
  "volume-not-found",
  "claim-held",
  "claim-raced",
  "push-rejected",
  "remote-unreachable",
  "remote-has-commits",
  "remote-mismatch",
  "volume-not-empty",
  "invalid-document",
  "approval-order",
  "unsupported-runtime",
];

function run(args: string[]): { status: number | null; stdout: string; stderr: string } {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: PROJECT_ROOT, encoding: "utf8" });
}

/** The command names that the help text lists. The `key` group's names are two words, such as `key add`. */
function helpCommands(text: string): string[] {
  const lines = text.split("\n");
  return lines
    .slice(lines.indexOf("Commands:") + 1)
    .filter((line) => line.startsWith("  "))
    .map((line) => {
      const words = line.trim().split(" ");
      return words[0] === "key" ? words.slice(0, 2).join(" ") : words[0];
    });
}

describe("describe", () => {
  test("reports no runtime module requirements", () => {
    const result = run(["describe", "--json"]);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual((JSON.parse(result.stdout) as { requires: Record<string, string> }).requires, {});
    assert.deepEqual(describeModule({ module: "logbook", version: "0.1.2" }).requires, {});
  });

  test("lists every command that the help text lists, and no other", () => {
    const help = run(["--help"]);
    const described = run(["describe", "--json"]);
    assert.equal(described.status, 0, described.stderr);
    const commands = (JSON.parse(described.stdout) as { commands: Array<{ name: string }> }).commands.map(
      ({ name }) => name,
    );
    assert.deepEqual(commands, helpCommands(help.stdout));
    assert.ok(commands.includes("describe"));
  });

  test("lists every error code with its exit code and meaning, including each specific code", () => {
    const { errors } = JSON.parse(run(["describe", "--json"]).stdout) as {
      errors: Array<{ code: string; exit_code: number; meaning: string }>;
    };
    assert.deepEqual(
      errors.map(({ code }) => code),
      Object.keys(ERROR_CODES),
    );
    for (const code of R6_CODES)
      assert.ok(
        errors.some((error) => error.code === code),
        code,
      );
    for (const error of errors) {
      assert.ok([1, 2, 3, 4].includes(error.exit_code), error.code);
      assert.ok(error.meaning.length > 0, error.code);
    }
  });

  test("prints the module and a prose list of commands without --json", () => {
    const result = run(["describe"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /^logbook \S+\nCommands:\n  init <name> <path> \[--remote <url>\]\n      Registers a volume/,
    );
    assert.match(result.stdout, /\nError codes:\n  usage \(exit 1\): /);
  });

  test("shows the 3-to-5-character pattern for every key and change ID", () => {
    const described = run(["describe", "--json"]);
    assert.equal(described.status, 0, described.stderr);
    const patterns = [...described.stdout.matchAll(/"pattern":"([^"]*)"/g)].map(([, pattern]) => pattern);
    const keyPatterns = patterns.filter((pattern) => pattern.includes("[A-Z][A-Z0-9]{"));
    assert.ok(keyPatterns.length > 0);
    for (const pattern of keyPatterns) assert.ok(pattern.includes("[A-Z][A-Z0-9]{2,4}"), pattern);
    assert.ok(patterns.includes("^[A-Z][A-Z0-9]{2,4}$"));
    assert.ok(patterns.includes("^(?<key>[A-Z][A-Z0-9]{2,4})-(?<number>[0-9]{4})$"));
    assert.ok(!described.stdout.includes("{1,4}"));
  });

  test("lists key add and key list with their options and output fields", () => {
    const described = run(["describe", "--json"]);
    assert.equal(described.status, 0, described.stderr);
    const commands = (
      JSON.parse(described.stdout) as {
        commands: Array<{
          name: string;
          usage: string;
          options: { properties: Record<string, unknown>; required: string[] };
          output: { type: string; fields: Record<string, string> };
        }>;
      }
    ).commands;
    const add = commands.find(({ name }) => name === "key add")!;
    const list = commands.find(({ name }) => name === "key list")!;
    assert.equal(add.usage, "<key> --repo <id> [--volume <name>] [--reuse]");
    assert.deepEqual(Object.keys(add.options.properties), ["repo", "volume", "reuse"]);
    assert.deepEqual(add.options.required, ["repo"]);
    assert.deepEqual(Object.keys(add.output.fields), ["repository", "volume", "key", "ranges", "commit", "sync"]);
    assert.equal(list.usage, "[--repo <id>] [--volume <name>]");
    assert.deepEqual(Object.keys(list.options.properties), ["repo", "volume"]);
    assert.equal(list.output.type, "array");
    assert.deepEqual(Object.keys(list.output.fields), ["repository", "volume", "key", "ranges"]);
    assert.match(list.output.fields.ranges, /key, first change number, and last change number or null/);
    const help = run(["--help"]).stdout;
    assert.match(
      help,
      /\n  key add <key> --repo <id> \[--volume <name>\] \[--reuse\]\n  key change <key> --repo <id> \[--reuse\]\n  key list \[--repo <id>\] \[--volume <name>\]\n/,
    );
    assert.equal(run(["key", "list", "--help"]).stdout, help);
  });

  test("lists key change, --reuse on key add and key change, and the former_ids field", () => {
    const described = run(["describe", "--json"]);
    assert.equal(described.status, 0, described.stderr);
    const commands = (
      JSON.parse(described.stdout) as {
        commands: Array<{
          name: string;
          usage: string;
          options: { properties: Record<string, { type?: string }>; required: string[] };
          output: { fields: Record<string, string> };
        }>;
      }
    ).commands;
    const change = commands.find(({ name }) => name === "key change")!;
    assert.equal(change.usage, "<key> --repo <id> [--reuse]");
    assert.deepEqual(Object.keys(change.options.properties), ["repo", "reuse"]);
    assert.deepEqual(change.options.required, ["repo"]);
    assert.deepEqual(Object.keys(change.output.fields), [
      "repository",
      "volume",
      "key",
      "ranges",
      "commit",
      "rewritten",
      "warnings",
      "sync",
    ]);
    for (const name of ["key add", "key change"]) {
      assert.equal(commands.find((command) => command.name === name)!.options.properties.reuse.type, "boolean", name);
    }
    for (const name of ["list", "show"]) {
      const fields = commands.find((command) => command.name === name)!.output.fields;
      assert.match(fields.former_ids, /former IDs/, name);
      assert.match(fields.path, /keeps the key the change was created with/, name);
    }
  });

  test("lists the warnings field for every write command", () => {
    const described = run(["describe", "--json"]);
    const commands = (
      JSON.parse(described.stdout) as { commands: Array<{ name: string; output: { fields: Record<string, string> } }> }
    ).commands;
    const write = commands.find(({ name }) => name === "write")!;
    assert.match(write.output.fields.warnings, /oversized or repeated tasks/);
    assert.deepEqual(Object.keys(write.output.fields).slice(-2), ["sync", "warnings"]);
  });

  test("lists init with two required arguments, name and path", () => {
    const described = run(["describe", "--json"]);
    assert.equal(described.status, 0, described.stderr);
    const commands = (
      JSON.parse(described.stdout) as {
        commands: Array<{
          name: string;
          usage: string;
          arguments: { prefixItems: Array<{ title: string }>; minItems: number; maxItems: number };
          options: { properties: Record<string, unknown>; required: string[] };
        }>;
      }
    ).commands;
    const init = commands.find(({ name }) => name === "init")!;
    assert.equal(init.usage, "<name> <path> [--remote <url>]");
    assert.deepEqual(
      init.arguments.prefixItems.map(({ title }) => title),
      ["name", "path"],
    );
    assert.equal(init.arguments.minItems, 2);
    assert.equal(init.arguments.maxItems, 2);
    assert.deepEqual(Object.keys(init.options.properties), ["remote"]);
    assert.deepEqual(init.options.required, []);
    const clone = commands.find(({ name }) => name === "clone")!;
    assert.equal(clone.usage, "<name> <path> --remote <url>");
    assert.deepEqual(clone.options.required, ["remote"]);
  });

  test("lists the inside_logbook_root field of volumes", () => {
    const { commands } = JSON.parse(run(["describe", "--json"]).stdout) as {
      commands: Array<{ name: string; output: { fields: Record<string, string> } }>;
    };
    const volumes = commands.find(({ name }) => name === "volumes")!;
    assert.match(volumes.output.fields.inside_logbook_root, /the Logbook root or lies inside it/);
  });

  test("refuses arguments", () => {
    const result = run(["describe", "extra", "--json"]);
    assert.equal(result.status, 1);
    assert.equal(JSON.parse(result.stdout).error.code, "usage");
  });
});

describe("command table", () => {
  test("gives every command a summary, schemas, output fields, and known error codes", () => {
    for (const command of COMMANDS) {
      assert.ok(command.summary.trim().length > 0, `${command.name}: summary`);
      assert.equal(command.arguments.type, "array", `${command.name}: arguments schema`);
      assert.ok(Array.isArray(command.arguments.prefixItems), `${command.name}: arguments schema items`);
      assert.equal(command.options.type, "object", `${command.name}: options schema`);
      assert.equal(typeof command.options.properties, "object", `${command.name}: options schema properties`);
      assert.ok(Object.keys(command.output.fields).length > 0, `${command.name}: output fields`);
      assert.ok(command.errors.length > 0, `${command.name}: error codes`);
      assert.ok(command.errors.includes("usage"), `${command.name}: usage error`);
      for (const code of command.errors) assert.ok(code in ERROR_CODES, `${command.name}: ${code}`);
    }
  });

  test("names each command once, and the help text has one line per command", () => {
    const names = COMMANDS.map(({ name }) => name);
    assert.equal(new Set(names).size, names.length);
    assert.deepEqual(helpCommands(helpText()), names);
  });

  test("describe prints the queue option and target field without the parsers", () => {
    const description = describeModule({ module: "logbook", version: "9.9.9" });
    assert.equal(description.version, "9.9.9");
    assert.deepEqual(
      description.commands.map(({ name }) => name),
      COMMANDS.map(({ name }) => name),
    );
    assert.ok(description.commands.every((command) => !("parse" in command)));
    const queue = description.commands.find(({ name }) => name === "queue")!;
    assert.equal(queue.usage, "<change-id> [--machine <name>]");
    assert.ok((queue.options.properties as Record<string, unknown>).machine);
    const list = description.commands.find(({ name }) => name === "list")!;
    assert.ok("target_machine" in list.output.fields);
    JSON.stringify(description);
  });

  test("lists the record options and output fields for the new implementation values", () => {
    const description = describeModule({ module: "logbook", version: "1.2.0" });
    const command = (name: string) => description.commands.find((entry) => entry.name === name)!;
    const record = command("record");
    const options = record.options.properties as Record<string, { enum?: string[] }>;
    assert.ok(options["harness-model"]);
    assert.deepEqual(options["review-request"].enum, ["yes", "no"]);
    const ticket = (record.options.properties as Record<string, { anyOf?: unknown[] }>).ticket;
    assert.deepEqual(ticket.anyOf, [{ pattern: TICKET.source }, { const: "none" }]);
    assert.match(record.usage, /\[--ticket <ID\|none>\]/);
    for (const name of ["list", "show"]) {
      assert.ok("harness_model" in command(name).output.fields);
      assert.ok("review_request" in command(name).output.fields);
    }
  });

  test("says that abandon needs an open change and clears its queue and claim", () => {
    const description = describeModule({ module: "logbook", version: "1.4.0" });
    const abandon = description.commands.find(({ name }) => name === "abandon")!;
    assert.equal(abandon.summary, "Abandons an open change with a reason and clears its queue and claim.");
  });

  test("says which commands refuse or report a reference to a change in another volume, with the same error codes", () => {
    const description = describeModule({ module: "logbook", version: "1.4.0" });
    const command = (name: string) => description.commands.find((entry) => entry.name === name)!;
    for (const name of ["new", "write", "prerequisites", "check"])
      assert.match(command(name).summary, /changes? in (another volume|other volumes)/, name);
    assert.deepEqual(command("new").errors, [
      "usage",
      "volume-not-found",
      "not-found",
      "refused",
      "invalid-document",
      "push-rejected",
      "external",
    ]);
    const changeWrite = [
      "usage",
      "change-not-found",
      "not-found",
      "refused",
      "invalid-document",
      "push-rejected",
      "external",
    ];
    assert.deepEqual(command("prerequisites").errors, changeWrite);
    assert.deepEqual(command("write").errors, [...changeWrite, "approval-order"]);
    assert.deepEqual(command("check").errors, ["usage", "external"]);
  });

  test("covers each specific code of a caller-relevant case in at least one command", () => {
    const used = new Set(COMMANDS.flatMap(({ errors }) => errors));
    for (const code of R6_CODES.filter((code) => code !== "unsupported-runtime"))
      assert.ok(used.has(code as never), code);
  });
});
