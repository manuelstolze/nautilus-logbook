import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";
import { git } from "./helpers/git.ts";
import { registryEnv, registryPath } from "./helpers/registry.ts";

// Golden output: every command, in text and --json, against a fixture
// Logbook. The CLI runs as a process, so this test runs unchanged before and
// after the code moves. Set UPDATE_GOLDEN=1 to record the files from the
// current code.

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const GOLDEN_DIR = join(PROJECT_ROOT, "tests", "golden");
const UPDATE = process.env.UPDATE_GOLDEN === "1";
const VOLUME_DIR = join("local", "volumes", "private");

/** Maps a fixture path that starts with `volume/` into the fixture's volume, `VOLUME_DIR`. */
function mapVolumePath(root: string, path: string): string {
  return path.startsWith("volume/") ? join(root, VOLUME_DIR, path.slice("volume/".length)) : join(root, path);
}

type Fixture = { outside: string; root: string };
type Documents = { spec?: string; plan?: string; tasks?: string };
type Case = { name: string; argv: string[]; setup?: (fixture: Fixture) => Promise<void> };

async function write(root: string, relativePath: string, content: string | Uint8Array): Promise<void> {
  const path = mapVolumePath(root, relativePath);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

/** Writes a change folder. Each document is the frontmatter body between the `---` lines. */
async function change(root: string, folder: string, documents: Documents): Promise<void> {
  await mkdir(mapVolumePath(root, folder), { recursive: true });
  for (const [kind, body] of Object.entries(documents)) {
    if (body !== undefined) await write(root, `${folder}/${kind}.md`, `---\n${body}\n---\n\n# ${kind}\n`);
  }
}

async function makeFixture(): Promise<Fixture> {
  const outside = await mkdtemp(join(tmpdir(), "logbook-golden-"));
  const root = join(outside, "logbook");
  await mkdir(root, { recursive: true });
  await cp(join(PROJECT_ROOT, "scripts"), join(root, "scripts"), { recursive: true });
  if (existsSync(join(PROJECT_ROOT, "src"))) {
    await cp(join(PROJECT_ROOT, "src"), join(root, "src"), { recursive: true });
  }
  await copyFile(join(PROJECT_ROOT, "package.json"), join(root, "package.json"));
  const volume = join(root, VOLUME_DIR);
  await mkdir(volume, { recursive: true });
  git(volume, "init", "--quiet", "--initial-branch=main");
  git(volume, "commit", "--quiet", "--allow-empty", "-m", "start");
  await mkdir(dirname(registryPath(root)), { recursive: true });
  await writeFile(registryPath(root), `[volumes]\nprivate = ${JSON.stringify(volume)}\n`);
  await change(root, "volume/nautilus-bridge/NBR-0001-first-change", {
    spec: "status: approved\napproved: 2026-11-01\nqueued: yes\ntarget-machine: laptop-1",
    plan: "status: approved\napproved: 2026-11-01",
    tasks: "status: approved\napproved: 2026-11-02",
  });
  await change(root, "volume/nautilus-bridge/NBR-0002-second-change", {
    spec: "status: draft",
    plan: "status: draft",
  });
  await change(root, "volume/nautilus-bridge/NBR-0004-after-gap", {
    spec: [
      "status: done",
      "approved: 2026-11-03",
      "ticket: NBR-12",
      "remote: git@github.com:example/nautilus-bridge.git",
      "branch: feat/NBR-0004-after-gap",
      "merge-request: https://github.com/example/nautilus-bridge/pull/4",
      "merge-request-status: merged",
      "harness-type: claude",
      "harness-model: anthropic/claude-sonnet-4.5",
      "review-request: yes",
    ].join("\n"),
    plan: "status: approved\napproved: 2026-11-03",
    tasks: "status: approved\napproved: 2026-11-04",
  });
  await change(root, "volume/nautilus-logbook/NLO-0001-abandoned-change", {
    spec: "status: abandoned\nreason: Replaced by another change.",
    plan: "status: draft",
  });
  return { outside, root };
}

/** Writes a key record with one open range per repository, from 1 or the given first number. */
async function recordKeys(root: string, keys: Record<string, string | { key: string; first: number }>): Promise<void> {
  for (const [repository, value] of Object.entries(keys)) {
    const { key, first } = typeof value === "string" ? { key: value, first: 1 } : value;
    await write(
      root,
      `volume/${repository}/repository.toml`,
      `key = "${key}"\n\n[[ranges]]\nkey = "${key}"\nfirst = ${first}\n`,
    );
  }
}

/** Changes the key of nautilus-bridge from NBR to NBX, as `key change` writes it; its folders keep NBR. */
function renameBridgeKey(root: string): Promise<void> {
  return write(
    root,
    "volume/nautilus-bridge/repository.toml",
    'key = "NBX"\n\n[[ranges]]\nkey = "NBR"\nfirst = 1\nlast = 4\n\n[[ranges]]\nkey = "NBX"\nfirst = 1\n',
  );
}

/** The fixture's own repositories with their keys. */
const FIXTURE_KEYS = { "nautilus-bridge": "NBR", "nautilus-logbook": "NLO" };

/** A case whose fixture repositories have key records before its own setup. */
function withKeyRecords(item: Case): Case {
  return {
    ...item,
    setup: async (fixture) => {
      await recordKeys(fixture.root, FIXTURE_KEYS);
      await item.setup?.(fixture);
    },
  };
}

const removeVolume = async ({ root }: Fixture) => {
  await rm(join(root, VOLUME_DIR), { recursive: true, force: true });
  await rm(registryPath(root), { force: true });
};

const CASES: Record<string, Case[]> = {
  list: [
    { name: "all changes", argv: ["list"] },
    {
      name: "after a key change",
      argv: ["list", "--repo", "nautilus-bridge"],
      setup: ({ root }) => renameBridgeKey(root),
    },
    { name: "repository filter", argv: ["list", "--repo", "nautilus-logbook"] },
    { name: "status filter", argv: ["list", "--status", "approved"] },
    { name: "done status filter", argv: ["list", "--status", "done"] },
    { name: "both filters", argv: ["list", "--repo", "nautilus-bridge", "--status", "draft"] },
    { name: "filter without match", argv: ["list", "--repo", "nautilus-charts"] },
    { name: "invalid status", argv: ["list", "--status", "finished"] },
    { name: "unknown option", argv: ["list", "--owner", "someone"] },
    { name: "option without value", argv: ["list", "--repo"] },
    { name: "empty Logbook without volume", argv: ["list"], setup: removeVolume },
    {
      name: "empty Logbook with empty volume",
      argv: ["list"],
      setup: async (fixture) => {
        await removeVolume(fixture);
        const volume = join(fixture.root, VOLUME_DIR);
        await mkdir(volume, { recursive: true });
        git(volume, "init", "--quiet", "--initial-branch=main");
        git(volume, "commit", "--quiet", "--allow-empty", "-m", "start");
        await mkdir(dirname(registryPath(fixture.root)), { recursive: true });
        await writeFile(registryPath(fixture.root), `[volumes]\nprivate = ${JSON.stringify(volume)}\n`);
      },
    },
    {
      name: "skipped folders",
      argv: ["list"],
      setup: async ({ root }) => {
        await change(root, "volume/.hidden/HID-0001-hidden", { spec: "status: draft", plan: "status: draft" });
        await change(root, "volume/__pycache__/PYC-0001-cache", { spec: "status: draft", plan: "status: draft" });
        await mkdir(join(root, VOLUME_DIR, "nautilus-bridge", "not-a-change"), { recursive: true });
        await write(root, "volume/nautilus-bridge/NBR-0009-a-file", "not a folder\n");
      },
    },
  ],
  show: [
    { name: "change with tasks", argv: ["show", "NBR-0001"] },
    { name: "former ID after a key change", argv: ["show", "NBR-0001"], setup: ({ root }) => renameBridgeKey(root) },
    { name: "change without tasks", argv: ["show", "NBR-0002"] },
    { name: "change with ticket and implementation fields", argv: ["show", "NBR-0004"] },
    { name: "abandoned change", argv: ["show", "NLO-0001"] },
    {
      name: "change with prerequisites, queue flag, and claim",
      argv: ["show", "NBR-0001"],
      setup: ({ root }) =>
        change(root, "volume/nautilus-bridge/NBR-0001-first-change", {
          spec: "status: approved\napproved: 2026-11-01\nprerequisites: NLO-0001, NLO-9999\nqueued: yes\ntarget-machine: laptop-1\nclaimed-by: laptop-1",
        }),
    },
    { name: "invalid change ID", argv: ["show", "nbr-1"] },
    { name: "unknown change", argv: ["show", "NBR-0099"] },
    {
      name: "change ID used twice",
      argv: ["show", "NBR-0001"],
      setup: ({ root }) =>
        change(root, "volume/nautilus-charts/NBR-0001-copy", { spec: "status: draft", plan: "status: draft" }),
    },
    { name: "without change ID", argv: ["show"] },
    { name: "with two change IDs", argv: ["show", "NBR-0001", "NBR-0002"] },
    { name: "without volume", argv: ["show", "NBR-0001"], setup: removeVolume },
    {
      name: "change with invalid documents",
      argv: ["show", "NBR-0002"],
      setup: async ({ root }) => {
        await write(root, "volume/nautilus-bridge/NBR-0002-second-change/spec.md", "no frontmatter\n");
        await write(root, "volume/nautilus-bridge/NBR-0002-second-change/plan.md", "---\napproved: 2026-11-01\n---\n");
        await mkdir(mapVolumePath(root, "volume/nautilus-bridge/NBR-0002-second-change/tasks.md"));
      },
    },
    {
      name: "change with an unreadable specification",
      argv: ["show", "NBR-0002"],
      setup: ({ root }) =>
        write(
          root,
          "volume/nautilus-bridge/NBR-0002-second-change/spec.md",
          new Uint8Array([0x2d, 0x2d, 0x2d, 0x0a, 0xff, 0x0a]),
        ),
    },
  ],
  next: [
    { name: "used key with a gap", argv: ["next", "NBR"] },
    { name: "new key", argv: ["next", "ZZZ"] },
    { name: "with repository and slug", argv: ["next", "NBR", "--repo", "nautilus-bridge", "--slug", "new-thing"] },
    { name: "slug before repository", argv: ["next", "NLO", "--slug", "new-thing", "--repo", "nautilus-logbook"] },
    { name: "only repository", argv: ["next", "NBR", "--repo", "nautilus-bridge"] },
    { name: "only slug", argv: ["next", "NBR", "--slug", "new-thing"] },
    { name: "invalid key", argv: ["next", "nbr"] },
    { name: "two-character key", argv: ["next", "NB"] },
    {
      name: "invalid key with repository and slug",
      argv: ["next", "N", "--repo", "nautilus-bridge", "--slug", "new-thing"],
    },
    { name: "invalid repository ID", argv: ["next", "NBR", "--repo", "Nautilus_Bridge", "--slug", "new-thing"] },
    { name: "invalid slug", argv: ["next", "NBR", "--repo", "nautilus-bridge", "--slug", "New-Thing"] },
    { name: "without key", argv: ["next"] },
    { name: "option instead of key", argv: ["next", "--repo", "nautilus-bridge"] },
    { name: "unknown option", argv: ["next", "NBR", "--title", "x"] },
    { name: "option without value", argv: ["next", "NBR", "--repo"] },
    { name: "without volume", argv: ["next", "NBR"], setup: removeVolume },
    {
      name: "key in other folders",
      argv: ["next", "NBR"],
      setup: async ({ root }) => {
        await change(root, "volume/nautilus-charts/NBR-0003-elsewhere", {
          spec: "status: draft",
          plan: "status: draft",
        });
        await mkdir(mapVolumePath(root, "volume/nautilus-bridge/NBR-0005-bad_slug"), { recursive: true });
        await mkdir(join(root, "nautilus-bridge/NBR-0006-old-layout"), { recursive: true });
      },
    },
  ],
  check: [
    { name: "ok", argv: ["check"] },
    {
      name: "repository folder without key record",
      argv: ["check"],
      setup: ({ root }) => rm(join(root, VOLUME_DIR, "nautilus-logbook", "repository.toml")),
    },
    {
      name: "malformed key record",
      argv: ["check"],
      setup: ({ root }) =>
        write(root, "volume/nautilus-logbook/repository.toml", 'key = "NLO"\n[[ranges]]\nkey = "NLO"\n'),
    },
    {
      name: "overlapping key ranges in two repositories",
      argv: ["check"],
      setup: ({ root }) =>
        write(
          root,
          "volume/nautilus-charts/repository.toml",
          'key = "NCH"\n\n[[ranges]]\nkey = "NBR"\nfirst = 2\nlast = 3\n\n[[ranges]]\nkey = "NCH"\nfirst = 1\n',
        ),
    },
    {
      name: "change folder outside key ranges",
      argv: ["check"],
      setup: ({ root }) => recordKeys(root, { "nautilus-bridge": { key: "NBR", first: 3 } }),
    },
    {
      name: "former change IDs after a key change",
      argv: ["check"],
      setup: async ({ root }) => {
        await renameBridgeKey(root);
        await change(root, "volume/nautilus-logbook/NLO-0001-abandoned-change", {
          spec: "status: abandoned\nreason: Replaced by another change.\nprerequisites: NBX-0002, NBR-0004",
          plan: "status: draft",
        });
      },
    },
    {
      name: "folder outside every range after a key change",
      argv: ["check"],
      setup: async ({ root }) => {
        await renameBridgeKey(root);
        await change(root, "volume/nautilus-bridge/NBR-0009-late", { spec: "status: draft", plan: "status: draft" });
      },
    },
    {
      name: "change ID resolving to two changes",
      argv: ["check"],
      setup: async ({ root }) => {
        await renameBridgeKey(root);
        await write(
          root,
          "volume/nautilus-charts/repository.toml",
          'key = "NCH"\n\n[[ranges]]\nkey = "NBX"\nfirst = 1\nlast = 1\n\n[[ranges]]\nkey = "NCH"\nfirst = 1\n',
        );
        await change(root, "volume/nautilus-charts/NBX-0001-charts", { spec: "status: draft", plan: "status: draft" });
      },
    },
    {
      name: "prerequisite cycle through former IDs",
      argv: ["check"],
      setup: async ({ root }) => {
        await renameBridgeKey(root);
        await change(root, "volume/nautilus-bridge/NBR-0001-first-change", {
          spec: "status: approved\napproved: 2026-11-01\nprerequisites: NBR-0002",
          plan: "status: approved\napproved: 2026-11-01",
          tasks: "status: approved\napproved: 2026-11-02",
        });
        await change(root, "volume/nautilus-bridge/NBR-0002-second-change", {
          spec: "status: draft\nprerequisites: NBX-0001",
          plan: "status: draft",
        });
      },
    },
    {
      name: "cross-volume references in open changes",
      argv: ["check"],
      setup: async ({ root }) => {
        const work = join(root, "local", "volumes", "work");
        await mkdir(work, { recursive: true });
        git(work, "init", "--quiet", "--initial-branch=main");
        git(work, "commit", "--quiet", "--allow-empty", "-m", "start");
        await writeFile(
          registryPath(root),
          `[volumes]\nprivate = ${JSON.stringify(join(root, VOLUME_DIR))}\nwork = ${JSON.stringify(work)}\n`,
        );
        await write(
          root,
          "local/volumes/work/tool/repository.toml",
          'key = "TOL"\n\n[[ranges]]\nkey = "TOL"\nfirst = 1\n',
        );
        const body = "# Follow NBR-0001\n\nSee NBR-0001 and TOL-0002, not ZZZ-0009.\n";
        const open = "status: draft\nprerequisites: NBR-0002";
        const done = "status: done\napproved: 2026-11-01\nprerequisites: NBR-0002";
        const abandoned = "status: abandoned\nreason: Dropped.\nprerequisites: NBR-0002";
        const approved = "status: approved\napproved: 2026-11-01";
        for (const [folder, spec, plan, tasks] of [
          ["TOL-0001-open", open, "status: draft", undefined],
          ["TOL-0002-done", done, approved, approved],
          ["TOL-0003-abandoned", abandoned, "status: draft", undefined],
        ] as const) {
          await write(root, `local/volumes/work/tool/${folder}/spec.md`, `---\n${spec}\n---\n\n${body}`);
          await write(root, `local/volumes/work/tool/${folder}/plan.md`, `---\n${plan}\n---\n\n# plan\n`);
          if (tasks !== undefined)
            await write(root, `local/volumes/work/tool/${folder}/tasks.md`, `---\n${tasks}\n---\n\n# tasks\n`);
        }
      },
    },
    { name: "without volume", argv: ["check"], setup: removeVolume },
    {
      name: "volume without .git",
      argv: ["check"],
      setup: ({ root }) => rm(join(root, VOLUME_DIR, ".git"), { recursive: true }),
    },
    { name: "with an argument", argv: ["check", "extra"] },
    {
      name: "folder errors",
      argv: ["check"],
      setup: async ({ root }) => {
        const draft = { spec: "status: draft", plan: "status: draft" };
        await mkdir(mapVolumePath(root, "volume/nautilus-bridge/bad-folder"), { recursive: true });
        await change(root, "volume/nautilus-bridge/NBR-0000-zero", draft);
        await change(root, "volume/nautilus-bridge/NBR-0001-duplicate", draft);
        await change(root, "volume/nautilus-charts/NBR-0007-other-repository", draft);
        await change(root, "volume/nautilus-logbook/NLX-0001-second-key", draft);
        await change(root, "volume/Bad_Repository/BAD-0001-bad-repository", draft);
        await change(root, "volume/nautilus-library/NLI-0001-extra-entries", draft);
        await write(root, "volume/nautilus-library/NLI-0001-extra-entries/notes.txt", "notes\n");
        await mkdir(mapVolumePath(root, "volume/nautilus-library/NLI-0001-extra-entries/assets"));
        await mkdir(mapVolumePath(root, "volume/nautilus-library/NLI-0001-extra-entries/tasks.md"));
        await change(root, "volume/nautilus-library/NLI-0002-missing-spec", { plan: "status: draft" });
        await mkdir(mapVolumePath(root, "volume/nautilus-library/NLI-0003-empty"));
        await write(root, "volume/nautilus-library/README.md", "not a change\n");
      },
    },
    {
      name: "frontmatter errors",
      argv: ["check"],
      setup: async ({ root }) => {
        await recordKeys(root, { "nautilus-charts": "NCH" });
        const folder = "volume/nautilus-charts/NCH-0001-frontmatter";
        await mkdir(mapVolumePath(root, folder), { recursive: true });
        await write(root, `${folder}/spec.md`, "# No frontmatter\n");
        await write(root, `${folder}/plan.md`, "---\nstatus: draft\n");
        await write(root, `${folder}/tasks.md`, "---\r\nstatus: draft\r\n---\r\n");
        const second = "volume/nautilus-charts/NCH-0002-fields";
        await write(
          root,
          `${second}/spec.md`,
          "---\nstatus: draft\n\nno colon here\nBad_Key: value\nempty:\nstatus: approved\nowner: someone\n---\n",
        );
        await write(
          root,
          `${second}/plan.md`,
          "---\nstatus: draft\nticket: NCH-1\nremote: https://example.com/x.git\n---\n",
        );
        await write(root, `${second}/tasks.md`, "---\nstatus: draft\nbranch: main\nreason: none\n---\n");
      },
    },
    {
      name: "status and approval errors",
      argv: ["check"],
      setup: async ({ root }) => {
        await recordKeys(root, { "nautilus-charts": "NCH" });
        const base = "volume/nautilus-charts";
        await change(root, `${base}/NCH-0001-invalid-statuses`, { spec: "status: finished", plan: "status: done" });
        await change(root, `${base}/NCH-0002-missing-status`, { spec: "ticket: NCH-2", plan: "approved: 2026-11-01" });
        await change(root, `${base}/NCH-0003-approved-without-date`, {
          spec: "status: approved",
          plan: "status: approved",
        });
        await change(root, `${base}/NCH-0004-draft-with-date`, {
          spec: "status: draft\napproved: 2026-11-01",
          plan: "status: draft\napproved: 2026-11-01",
        });
        await change(root, `${base}/NCH-0005-invalid-dates`, {
          spec: "status: approved\napproved: 2026-02-30",
          plan: "status: approved\napproved: 2026-2-1",
        });
        await change(root, `${base}/NCH-0006-states-differ`, {
          spec: "status: approved\napproved: 2026-11-01",
          plan: "status: draft",
        });
        await change(root, `${base}/NCH-0007-dates-differ`, {
          spec: "status: approved\napproved: 2026-11-01",
          plan: "status: approved\napproved: 2026-11-02",
        });
        await change(root, `${base}/NCH-0008-early-tasks`, {
          spec: "status: draft",
          plan: "status: draft",
          tasks: "status: draft",
        });
        await change(root, `${base}/NCH-0009-done-without-tasks`, {
          spec: "status: done\napproved: 2026-11-01",
          plan: "status: approved\napproved: 2026-11-01",
        });
        await change(root, `${base}/NCH-0010-done-with-draft-tasks`, {
          spec: "status: done\napproved: 2026-11-01",
          plan: "status: approved\napproved: 2026-11-01",
          tasks: "status: draft",
        });
        await change(root, `${base}/NCH-0011-abandoned-without-reason`, {
          spec: "status: abandoned",
          plan: "status: draft",
          tasks: "status: draft",
        });
        await change(root, `${base}/NCH-0012-reason-without-abandoned`, {
          spec: "status: draft\nreason: not needed",
          plan: "status: draft",
        });
        await change(root, `${base}/NCH-0013-invalid-ticket`, {
          spec: "status: draft\nticket: abc-12",
          plan: "status: draft",
        });
        await change(root, `${base}/NCH-0014-ticket-in-plan`, {
          spec: "status: draft\nticket: ABC-12",
          plan: "status: draft\nticket: ABC-12",
          tasks: "status: draft\nticket: ABC-12",
        });
        await change(root, `${base}/NCH-0015-abandoned-approved`, {
          spec: "status: abandoned\nreason: dropped\napproved: 2026-11-01",
          plan: "status: approved\napproved: 2026-11-01",
          tasks: "status: approved\napproved: 2026-11-02",
        });
      },
    },
    {
      name: "implementation field errors",
      argv: ["check"],
      setup: async ({ root }) => {
        await recordKeys(root, { "nautilus-charts": "NCH" });
        const base = "volume/nautilus-charts";
        const plan = "status: draft";
        const specs = [
          "remote: https://example.com/a.git",
          "branch: main",
          "merge-request: https://example.com/mr/1\nmerge-request-status: open",
          "remote: https://example.com/a.git\nbranch: main\nmerge-request: https://example.com/mr/1",
          "remote: https://example.com/a.git\nbranch: main\nmerge-request-status: open",
          "remote: https://example.com/a.git\nbranch: main\nmerge-request: https://example.com/mr/1\nmerge-request-status: pending",
          "remote: https://user@example.com/a.git\nbranch: main",
          "remote: ssh://user:secret@example.com/a.git\nbranch: main",
          "remote: ssh://git@example.com/a.git\nbranch: main",
          "remote: git@example.com:team/a.git\nbranch: main",
          "remote: https://example.com/a.git?token=x\nbranch: main",
          "remote: https://example.com/a.git#main\nbranch: main",
          "remote: git@example.com:team/a.git?x=1\nbranch: main",
          "remote: example.com/a.git\nbranch: main",
          "remote: http://example.com/a.git\nbranch: main",
          "remote: https://example.com/a.git\nbranch: main\nmerge-request: http://example.com/mr/1\nmerge-request-status: open",
          "remote: https://example.com/a.git\nbranch: main\nmerge-request: https://user@example.com/mr/1\nmerge-request-status: draft",
          "remote: https://example.com/a.git\nbranch: feature one",
          "remote: https://example.com/a.git\nbranch: feat/a..b",
          "remote: https://example.com/a.git\nbranch: -feat",
          "remote: https://example.com/a.git\nbranch: /feat",
          "remote: https://example.com/a.git\nbranch: feat/",
          "remote: https://example.com/a.git\nbranch: feat.lock",
          "branch: main\nmerge-request: https://example.com/mr/1\nmerge-request-status: open",
          "harness-type: Pi",
        ];
        for (const [index, fields] of specs.entries()) {
          const number = String(index + 1).padStart(4, "0");
          await change(root, `${base}/NCH-${number}-fields`, { spec: `status: draft\n${fields}`, plan });
        }
        await change(root, `${base}/NCH-0099-fields-in-plan`, {
          spec: "status: approved\napproved: 2026-11-01",
          plan: [
            "status: approved",
            "approved: 2026-11-01",
            "remote: https://example.com/a.git",
            "branch: main",
            "merge-request: https://example.com/mr/1",
            "merge-request-status: open",
            "harness-type: pi",
          ].join("\n"),
          tasks: "status: draft\nmerge-request-status: open",
        });
      },
    },
    {
      name: "old layout at the root",
      argv: ["check"],
      setup: async ({ root }) => {
        const draft = { spec: "status: draft", plan: "status: draft" };
        await change(root, "nautilus-bridge/NBR-0009-old-layout", draft);
        await change(root, "nautilus-bridge/not-a-change", draft);
        await change(root, "archive/OLD-0001-old", draft);
        await mkdir(join(root, "archive/OLD-0002-bad_slug"), { recursive: true });
        await change(root, "docs/DOC-0001-tool-folder", draft);
        await change(root, "templates/TPL-0001-tool-folder", draft);
        await change(root, ".hidden/HID-0001-dot-folder", draft);
        await write(root, "NBR-0010-root-file.md", "a file\n");
      },
    },
    {
      name: "document that is not valid UTF-8",
      argv: ["check"],
      setup: ({ root }) =>
        write(
          root,
          "volume/nautilus-bridge/NBR-0002-second-change/plan.md",
          new Uint8Array([0x2d, 0x2d, 0x2d, 0x0a, 0xc3, 0x28, 0x0a]),
        ),
    },
    {
      name: "warning with errors",
      argv: ["check"],
      setup: async ({ root }) => {
        await rm(join(root, VOLUME_DIR, ".git"), { recursive: true });
        await write(root, "volume/nautilus-bridge/NBR-0002-second-change/notes.md", "notes\n");
      },
    },
  ],
  usage: [
    { name: "help", argv: ["--help"] },
    { name: "short help", argv: ["-h"] },
    { name: "help after a command", argv: ["list", "--help"] },
    { name: "no arguments", argv: [] },
    { name: "json before the command", argv: ["--json", "list", "--repo", "nautilus-logbook"] },
    { name: "json after the command", argv: ["list", "--repo", "nautilus-logbook", "--json"] },
    { name: "json between arguments", argv: ["next", "--json", "NBR"] },
    { name: "unknown command", argv: ["view"] },
  ],
};
CASES.check = CASES.check.map(withKeyRecords);
CASES.next = CASES.next.map(withKeyRecords);

function normalize(text: string, paths: string[]): string {
  let result = text;
  for (const path of paths) {
    result = result.split(path).join("<TMP>");
    result = result.split(JSON.stringify(path).slice(1, -1)).join("<TMP>");
  }
  return result;
}

function runCli(fixture: Fixture, argv: string[]): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [join(fixture.root, "scripts", "logbook.ts"), ...argv], {
      cwd: fixture.outside,
      env: { ...process.env, ...registryEnv(fixture.root) },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (status) => resolvePromise({ status, stdout, stderr }));
  });
}

async function run(item: Case, json: boolean): Promise<string> {
  const fixture = await makeFixture();
  try {
    await item.setup?.(fixture);
    const argv = json ? [...item.argv, "--json"] : item.argv;
    const result = await runCli(fixture, argv);
    const text = [
      `## ${item.name}${json ? " (--json)" : ""}`,
      ["$ logbook", ...argv.map((argument) => JSON.stringify(argument))].join(" "),
      "--- stdout",
      result.stdout,
      "--- stderr",
      result.stderr,
      `--- exit: ${result.status}`,
    ].join("\n");
    return normalize(text, [await realpath(fixture.outside), fixture.outside]);
  } finally {
    await rm(fixture.outside, { recursive: true, force: true });
  }
}

/** Runs the jobs with a limited number in parallel and keeps their order. */
async function inParallel<T>(jobs: Array<() => Promise<T>>): Promise<T[]> {
  const results: T[] = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const index = next;
      next += 1;
      results[index] = await jobs[index]();
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(availableParallelism(), 8)) }, worker));
  return results;
}

describe("golden output", () => {
  for (const [group, cases] of Object.entries(CASES)) {
    test(group, async () => {
      const jobs = cases.flatMap((item) => [() => run(item, false), () => run(item, true)]);
      const actual = (await inParallel(jobs)).join("\n\n") + "\n";
      const path = join(GOLDEN_DIR, `${group}.txt`);
      if (UPDATE) {
        await mkdir(GOLDEN_DIR, { recursive: true });
        await writeFile(path, actual, "utf8");
      }
      assert.equal(actual, await readFile(path, "utf8"));
    });
  }
});

describe("reads without key records", () => {
  test("list, show, and volumes work on a volume without key records", async () => {
    const fixture = await makeFixture();
    try {
      const volume = join(fixture.root, VOLUME_DIR);
      for (const repository of ["nautilus-bridge", "nautilus-logbook"])
        assert.equal(existsSync(join(volume, repository, "repository.toml")), false);
      const listed = await runCli(fixture, ["list", "--json"]);
      assert.equal(listed.status, 0, listed.stderr);
      assert.deepEqual(
        JSON.parse(listed.stdout).map(({ id, key, repository }: { id: string; key: string; repository: string }) => ({
          id,
          key,
          repository,
        })),
        [
          { id: "NBR-0001", key: "NBR", repository: "nautilus-bridge" },
          { id: "NBR-0002", key: "NBR", repository: "nautilus-bridge" },
          { id: "NBR-0004", key: "NBR", repository: "nautilus-bridge" },
          { id: "NLO-0001", key: "NLO", repository: "nautilus-logbook" },
        ],
      );
      const shown = await runCli(fixture, ["show", "NLO-0001", "--json"]);
      assert.equal(shown.status, 0, shown.stderr);
      assert.deepEqual(
        { id: JSON.parse(shown.stdout).id, key: JSON.parse(shown.stdout).key },
        { id: "NLO-0001", key: "NLO" },
      );
      const volumes = await runCli(fixture, ["volumes", "--json"]);
      assert.equal(volumes.status, 0, volumes.stderr);
      assert.deepEqual(
        JSON.parse(volumes.stdout).map(
          ({ name, repositories, changes }: { name: string; repositories: number; changes: number }) => ({
            name,
            repositories,
            changes,
          }),
        ),
        [{ name: "private", repositories: 2, changes: 4 }],
      );
    } finally {
      await rm(fixture.outside, { recursive: true, force: true });
    }
  });
});
