import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";

// Rule VI of the constitution: the core, in src/domain/ and src/commands/,
// imports only other core files and does not use console or process.
// It also may not reach the network through globals such as fetch.
// src/domain/ is stricter still: it imports only src/domain/.

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Each core folder and the folders its files may import from. */
const ALLOWED: Record<string, string[]> = {
  "src/domain": ["src/domain"],
  "src/commands": ["src/domain", "src/commands"],
};

const SPECIFIER_PATTERNS = [
  /\bfrom\s*["']([^"']*)["']/g, // import ... from, import type ... from, export ... from
  /\bimport\s*["']([^"']*)["']/g, // side-effect import
  /\bimport\s*\(\s*["']([^"']*)["']\s*\)/g, // dynamic import
  /\brequire\s*\(\s*["']([^"']*)["']\s*\)/g,
];

function inside(path: string, folder: string): boolean {
  const offset = relative(folder, path);
  return offset !== "" && !offset.startsWith("..") && !offset.startsWith(sep) && !offset.includes(`..${sep}`);
}

/** Returns the rule VI violations in one core file. `path` is absolute. */
export function coreViolations(root: string, path: string, source: string): string[] {
  const label = relative(root, path);
  const coreFolder = Object.keys(ALLOWED).find((folder) => inside(path, join(root, folder)));
  if (!coreFolder) return [`${label}: not a core file`];
  const allowed = ALLOWED[coreFolder].map((folder) => join(root, folder));
  const violations: string[] = [];

  for (const pattern of SPECIFIER_PATTERNS) {
    for (const match of source.matchAll(pattern)) {
      const specifier = match[1];
      if (!specifier.startsWith("./") && !specifier.startsWith("../")) {
        violations.push(`${label}: imports ${JSON.stringify(specifier)}, which is outside the core`);
        continue;
      }
      const target = resolve(dirname(path), specifier);
      if (!allowed.some((folder) => inside(target, folder))) {
        violations.push(`${label}: imports ${JSON.stringify(specifier)}, which ${coreFolder}/ may not use`);
      }
    }
  }
  if (/\bimport\s*\(\s*[^"'\s)]/.test(source))
    violations.push(`${label}: uses a dynamic import that is not a string literal`);
  if (/\brequire\s*\(\s*[^"'\s)]/.test(source)) violations.push(`${label}: uses require with a non-literal argument`);
  for (const word of ["console", "process", "fetch", "WebSocket", "XMLHttpRequest", "EventSource"]) {
    if (new RegExp(`\\b${word}\\b`).test(source)) violations.push(`${label}: uses ${word}`);
  }
  return violations;
}

function typeScriptFiles(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true }).flatMap((item) => {
    const path = join(folder, item.name);
    if (item.isDirectory()) return typeScriptFiles(path);
    return item.name.endsWith(".ts") ? [path] : [];
  });
}

describe("architecture", () => {
  test("core files import only core files and do no I/O", () => {
    const files = Object.keys(ALLOWED).flatMap((folder) => typeScriptFiles(join(REPO_ROOT, folder)));
    assert.ok(files.length > 0, "no core files found");
    const violations = files.flatMap((path) => coreViolations(REPO_ROOT, path, readFileSync(path, "utf8")));
    assert.deepEqual(violations, []);
  });

  test("detects each kind of violation", () => {
    const domain = join(REPO_ROOT, "src/domain/sample.ts");
    const commands = join(REPO_ROOT, "src/commands/sample.ts");
    const samples: Array<{ path: string; source: string; expected: string }> = [
      { path: domain, source: 'import { readFileSync } from "node:fs";\n', expected: '"node:fs"' },
      { path: domain, source: 'import "node:fs";\n', expected: '"node:fs"' },
      { path: domain, source: 'import { join } from "node:path";\n', expected: '"node:path"' },
      { path: domain, source: 'import { parse } from "yaml";\n', expected: '"yaml"' },
      {
        path: commands,
        source: 'import { FileStore } from "../adapters/file-store.ts";\n',
        expected: '"../adapters/file-store.ts"',
      },
      { path: commands, source: 'import type { Stats } from "node:fs";\n', expected: '"node:fs"' },
      {
        path: commands,
        source: 'import type {\n  Options,\n} from "../adapters/cli.ts";\n',
        expected: '"../adapters/cli.ts"',
      },
      {
        path: domain,
        source: 'import type { ChangeStore } from "../commands/ports.ts";\n',
        expected: '"../commands/ports.ts"',
      },
      {
        path: domain,
        source: 'export { Logbook } from "../../scripts/logbook.ts";\n',
        expected: '"../../scripts/logbook.ts"',
      },
      { path: domain, source: 'const fs = await import("node:fs");\n', expected: '"node:fs"' },
      { path: domain, source: 'const name = "node:fs";\nconst fs = await import(name);\n', expected: "dynamic import" },
      { path: domain, source: 'const fs = require("node:fs");\n', expected: '"node:fs"' },
      { path: domain, source: 'console.log("hello");\n', expected: "uses console" },
      { path: commands, source: "const home = process.env.HOME;\n", expected: "uses process" },
      { path: domain, source: 'process.stdout.write("hello\\n");\n', expected: "uses process" },
      { path: commands, source: 'const response = await fetch("https://example.com");\n', expected: "uses fetch" },
      { path: domain, source: 'const socket = new WebSocket("wss://example.com");\n', expected: "uses WebSocket" },
    ];
    for (const sample of samples) {
      const violations = coreViolations(REPO_ROOT, sample.path, sample.source);
      assert.ok(
        violations.some((violation) => violation.includes(sample.expected)),
        `expected a violation with ${sample.expected} for:\n${sample.source}\ngot ${JSON.stringify(violations)}`,
      );
    }
  });

  test("allows imports inside the core", () => {
    const commands = join(REPO_ROOT, "src/commands/sample.ts");
    const source =
      'import { listChanges } from "../domain/records.ts";\nimport type { ChangeStore } from "./ports.ts";\n';
    assert.deepEqual(coreViolations(REPO_ROOT, commands, source), []);
  });
});

// Only these source files may start processes; every other file in src reaches
// them through an injected port, as the testing-boundaries skill says.
const BOUNDARY_FILES: readonly string[] = ["src/adapters/git-cli.ts"];
const BOUNDARY_SKILL = ".agents/skills/engineering/testing-boundaries/SKILL.md";

/** Returns the boundary violation of one file, or nothing. `path` is absolute. */
export function boundaryViolations(root: string, path: string, source: string): string[] {
  const label = relative(root, path).split(sep).join("/");
  if (!label.startsWith("src/") || BOUNDARY_FILES.includes(label)) return [];
  const specifiers = SPECIFIER_PATTERNS.flatMap((pattern) => [...source.matchAll(pattern)].map((match) => match[1]));
  if (!specifiers.some((specifier) => specifier === "node:child_process" || specifier === "child_process")) return [];
  return [
    `${label} imports node:child_process but is not a boundary file; inject a port instead, as ${BOUNDARY_SKILL} says`,
  ];
}

describe("process boundary", () => {
  test("only the boundary files in src import node:child_process", () => {
    const files = typeScriptFiles(join(REPO_ROOT, "src"));
    assert.ok(files.length > 0, "no source files found");
    const violations = files.flatMap((path) => boundaryViolations(REPO_ROOT, path, readFileSync(path, "utf8")));
    assert.deepEqual(violations, []);
  });

  test("names the file and the skill for any other src file", () => {
    const samples = [
      { path: "src/adapters/file-store.ts", source: 'import { spawnSync } from "node:child_process";\n' },
      { path: "src/commands/sample.ts", source: 'const { spawn } = await import("child_process");\n' },
    ];
    for (const { path, source } of samples) {
      const violations = boundaryViolations(REPO_ROOT, join(REPO_ROOT, path), source);
      assert.equal(violations.length, 1);
      assert.match(violations[0], new RegExp(`^${path} imports node:child_process`));
      assert.ok(violations[0].includes(BOUNDARY_SKILL));
    }
  });

  test("allows the boundary files, tests, scripts, and bin", () => {
    const source = 'import { spawnSync } from "node:child_process";\n';
    for (const path of ["src/adapters/git-cli.ts", "tests/git-cli.test.ts", "scripts/logbook.ts", "bin/logbook.js"]) {
      assert.deepEqual(boundaryViolations(REPO_ROOT, join(REPO_ROOT, path), source), []);
    }
  });
});
