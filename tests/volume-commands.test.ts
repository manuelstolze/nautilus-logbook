import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { check } from "../src/commands/check.ts";
import { addKey } from "../src/commands/key-add.ts";
import { changeRepositoryKey } from "../src/commands/key-change.ts";
import { createChange } from "../src/commands/new.ts";
import { list } from "../src/commands/list.ts";
import { next } from "../src/commands/next.ts";
import { prerequisites } from "../src/commands/prerequisites.ts";
import { show } from "../src/commands/show.ts";
import { syncBeforeRead } from "../src/commands/read-sync.ts";
import { sync } from "../src/commands/sync-command.ts";
import { DEFAULT_SYNC_SETTING } from "../src/commands/sync.ts";
import { writeDocument } from "../src/commands/write.ts";
import { cloneVolume, initVolume, listVolumes } from "../src/commands/volume-admin.ts";
import type { VolumeRegistration, VolumeRegistry } from "../src/commands/ports.ts";
import { LogbookError } from "../src/domain/errors.ts";
import { failure } from "./helpers/errors.ts";
import type { VolumePorts } from "../src/commands/ports.ts";
import { FakeGit } from "./fakes/fake-git.ts";
import { MemoryStore } from "./fakes/memory-store.ts";

function setup(): {
  ports: VolumePorts;
  work: MemoryStore;
  privateStore: MemoryStore;
  workGit: FakeGit;
  privateGit: FakeGit;
} {
  const work = new MemoryStore("work");
  const privateStore = new MemoryStore("private");
  const workGit = new FakeGit();
  const privateGit = new FakeGit();
  return {
    work,
    privateStore,
    workGit,
    privateGit,
    ports: {
      rootStore: new MemoryStore("root"),
      volumes: [
        { name: "work", store: work, git: workGit },
        { name: "private", store: privateStore, git: privateGit },
      ],
    },
  };
}

const APPROVED = {
  spec: "status: approved\napproved: 2026-11-01",
  plan: "status: approved\napproved: 2026-11-01",
};

function memoryRegistry(): VolumeRegistry & { registrations: VolumeRegistration[] } {
  const registrations: VolumeRegistration[] = [];
  return {
    registrations,
    list: async () => [...registrations],
    validate: async (name, path) => ({ name, path, insideRoot: false }),
    register: async (name, path) => {
      const registration = { name, path, insideRoot: false };
      registrations.push(registration);
      return registration;
    },
    unregister: async (name, path) => {
      const index = registrations.findIndex((entry) => entry.name === name && entry.path === path);
      if (index >= 0) registrations.splice(index, 1);
    },
  };
}

describe("clone volume", () => {
  test("clones before registering and exposes the upstream and changes", async () => {
    const git = new FakeGit();
    git.remote = ["base", "remote-change"];
    const store = new MemoryStore("copy").addChange("sample-repo", "ABC-0001-change");
    const registry = memoryRegistry();
    const steps: string[] = [];
    const clone = git.clone.bind(git);
    git.clone = async (remote) => {
      steps.push("clone");
      return clone(remote);
    };
    const register = registry.register.bind(registry);
    registry.register = async (name, path) => {
      steps.push("register");
      return register(name, path);
    };

    assert.deepEqual(await cloneVolume({ registry, openGit: () => git }, "copy", "/volumes/copy", "remote"), {
      exitCode: 0,
      name: "copy",
    });
    assert.deepEqual(steps, ["clone", "register"]);
    assert.deepEqual(registry.registrations, [{ name: "copy", path: "/volumes/copy", insideRoot: false }]);
    assert.equal(await git.upstream(), "origin/main");
    assert.equal(
      (await listVolumes({ registry, setting: DEFAULT_SYNC_SETTING, openVolume: () => ({ store, git }) })).volumes[0]
        .has_upstream,
      true,
    );

    const result = await list({ rootStore: new MemoryStore("root"), volumes: [{ name: "copy", store, git }] });
    assert.deepEqual(
      result.records.map(({ id, volume }) => [id, volume]),
      [["ABC-0001", "copy"]],
    );
  });

  test("clones an empty remote as a registered volume with an upstream", async () => {
    const git = new FakeGit();
    git.repository = false;
    git.upstreamName = null;
    git.originUrl = null;
    git.remote = [];
    git.local = [];
    git.tracking = [];
    const registry = memoryRegistry();
    await cloneVolume({ registry, openGit: () => git }, "empty", "/volumes/empty", "empty-remote");
    assert.deepEqual(registry.registrations, [{ name: "empty", path: "/volumes/empty", insideRoot: false }]);
    assert.equal(await git.upstream(), "origin/main");
    assert.deepEqual(git.local, []);
  });

  test("uses registry errors before calling Git", async () => {
    const refusals = [
      { name: "Bad_Name", path: "/volumes/bad", code: "usage" as const, message: "invalid volume name" },
      { name: "copy", path: "/volumes/copy", code: "refused" as const, message: "volume name is taken" },
      { name: "copy", path: "/logbook/copy", code: "usage" as const, message: "path is inside the Logbook root" },
      { name: "copy", path: "/volumes/work", code: "refused" as const, message: "path is already registered" },
    ];
    for (const refusal of refusals) {
      const git = new FakeGit();
      const registry: VolumeRegistry = {
        list: async () => [],
        validate: async () => {
          throw new LogbookError(refusal.code, refusal.message);
        },
        register: async () => {
          throw new Error("must not register");
        },
        unregister: async () => {},
      };
      await assert.rejects(
        cloneVolume({ registry, openGit: () => git }, refusal.name, refusal.path, "remote"),
        failure(refusal.message, refusal.code),
      );
      assert.deepEqual(git.calls, []);
    }
  });

  test("reports a non-empty path and an unreachable remote without registering", async () => {
    const registry = memoryRegistry();
    const notEmptyGit = new FakeGit();
    notEmptyGit.clone = async () => ({ type: "not-empty" });
    await assert.rejects(
      cloneVolume({ registry, openGit: () => notEmptyGit }, "copy", "/volumes/copy", "remote"),
      failure("cannot clone volume 'copy': target path is not empty", "volume-not-empty"),
    );
    assert.deepEqual(registry.registrations, []);

    const unreachableGit = new FakeGit();
    unreachableGit.unreachable = true;
    await assert.rejects(
      cloneVolume({ registry, openGit: () => unreachableGit }, "copy", "/volumes/copy", "remote"),
      failure("cannot clone volume 'copy': remote not found", "remote-unreachable"),
    );
    assert.deepEqual(registry.registrations, []);
  });

  test("removes a clone when registration fails", async () => {
    const git = new FakeGit();
    const registry: VolumeRegistry = {
      list: async () => [],
      validate: async (name, path) => ({ name, path, insideRoot: false }),
      register: async () => {
        throw new Error("registry unavailable");
      },
      unregister: async () => {},
    };
    await assert.rejects(
      cloneVolume({ registry, openGit: () => git }, "copy", "/volumes/copy", "remote"),
      /registry unavailable/,
    );
    assert.equal(git.repository, false);
    assert.equal(await git.upstream(), null);
    assert.ok(git.calls.includes("rollbackClone"));
  });
});

describe("init volume with remote", () => {
  test("makes and pushes an initial commit, then pushes the first change", async () => {
    const git = new FakeGit();
    git.repository = false;
    git.upstreamName = null;
    git.originUrl = null;
    git.local = [];
    git.tracking = [];
    git.remote = [];
    const registry = memoryRegistry();
    const ports = { registry, openGit: () => git };

    assert.deepEqual(await initVolume(ports, "work", "/volumes/work", "remote"), { exitCode: 0, name: "work" });
    assert.deepEqual(git.remote, ["commit-1"]);
    assert.equal(await git.upstream(), "origin/main");
    assert.equal(git.originUrl, "remote");

    const store = new MemoryStore("work").setKeyRecord("sample-repo", "ABC");
    const result = await createChange(
      { rootStore: new MemoryStore("root"), volumes: [{ name: "work", store, git }] },
      DEFAULT_SYNC_SETTING,
      { key: "ABC", repository: "sample-repo", slug: "first", title: "First change" },
    );
    assert.equal(result.volume, "work");
    assert.deepEqual(git.remote, ["commit-1", "commit-2"]);
  });
});

describe("init remote refusals", () => {
  test("refuses a remote with commits before creating or registering a volume", async () => {
    const git = new FakeGit();
    git.repository = false;
    git.remote = ["existing-commit"];
    git.local = [];
    git.tracking = [];
    git.upstreamName = null;
    git.originUrl = null;
    const registry = memoryRegistry();
    await assert.rejects(
      initVolume({ registry, openGit: () => git }, "work", "/volumes/work", "remote"),
      failure("the remote for volume 'work' already has commits; use logbook clone", "remote-has-commits"),
    );
    assert.deepEqual(registry.registrations, []);
    assert.deepEqual(git.calls, ["remoteHasCommits"]);
  });

  test("refuses a different origin without changing the repository or registry", async () => {
    const git = new FakeGit();
    git.remote = [];
    git.originUrl = "another-remote";
    const registry = memoryRegistry();
    await assert.rejects(
      initVolume({ registry, openGit: () => git }, "work", "/volumes/work", "remote"),
      failure("volume 'work' already has a different origin", "remote-mismatch"),
    );
    assert.deepEqual(registry.registrations, []);
    assert.equal(git.originUrl, "another-remote");
    assert.deepEqual(git.calls, ["remoteHasCommits", "isRepository", "origin"]);
    assert.equal(git.calls.includes("init"), false);
    assert.equal(git.calls.includes("setRemote"), false);
  });
});

describe("init remote rollback", () => {
  test("removes a new repository and registration after a failed push, then retries cleanly", async () => {
    const git = new FakeGit();
    git.repository = false;
    git.upstreamName = null;
    git.originUrl = null;
    git.local = [];
    git.tracking = [];
    git.remote = [];
    git.pushUnreachable = true;
    const registry = memoryRegistry();
    const ports = { registry, openGit: () => git };

    await assert.rejects(initVolume(ports, "work", "/volumes/work", "remote"), /cannot push the initial commit/);
    assert.deepEqual(registry.registrations, []);
    assert.equal(git.repository, false);
    assert.deepEqual(git.local, []);
    assert.deepEqual(git.remote, []);

    git.pushUnreachable = false;
    assert.deepEqual(await initVolume(ports, "work", "/volumes/work", "remote"), { exitCode: 0, name: "work" });
    assert.deepEqual(registry.registrations, [{ name: "work", path: "/volumes/work", insideRoot: false }]);
    assert.equal(git.repository, true);
    assert.equal(await git.upstream(), "origin/main");
  });

  test("keeps a repository that existed before a failed push", async () => {
    const git = new FakeGit();
    git.local = ["base"];
    git.tracking = ["base"];
    git.remote = [];
    git.upstreamName = null;
    git.originUrl = null;
    git.pushUnreachable = true;
    const registry = memoryRegistry();

    await assert.rejects(
      initVolume({ registry, openGit: () => git }, "work", "/volumes/work", "remote"),
      /cannot push the initial commit/,
    );
    assert.deepEqual(registry.registrations, []);
    assert.equal(git.repository, true);
    assert.deepEqual(git.local, ["base"]);
    assert.deepEqual(git.commits, []);
    assert.equal(git.originUrl, null);
  });
});

describe("volume summary", () => {
  test("reports each cached sync state without fetching", async () => {
    const names = ["synced", "ahead", "behind", "diverged", "off", "none"];
    const registrations = names.map((name) => ({ name, path: `/${name}`, insideRoot: name === "synced" }));
    const stores = new Map(names.map((name) => [name, new MemoryStore(name)]));
    const gits = new Map(names.map((name) => [name, new FakeGit()]));
    const configure = (name: string, local: string[], tracking: string[], fetchAge: number | null) => {
      const git = gits.get(name)!;
      git.local = local;
      git.tracking = tracking;
      git.fetchAge = fetchAge;
    };
    configure("synced", ["base"], ["base"], 0);
    configure("ahead", ["base", "local"], ["base"], 1);
    configure("behind", ["base"], ["base", "remote"], null);
    configure("diverged", ["base", "local"], ["base", "remote"], 12);
    configure("off", ["base", "local"], ["base"], 4);
    gits.get("none")!.upstreamName = null;

    const registry: VolumeRegistry = {
      list: async () => registrations,
      validate: async (name, path) => ({ name, path, insideRoot: false }),
      register: async (): Promise<VolumeRegistration> => {
        throw new Error("not used");
      },
      unregister: async () => {},
    };
    const openVolume = (name: string) => ({ store: stores.get(name)!, git: gits.get(name)! });
    const active = await listVolumes({ registry, setting: DEFAULT_SYNC_SETTING, openVolume });
    assert.deepEqual(
      active.volumes.map(({ name, sync }) => [name, sync]),
      [
        ["synced", { state: "synced", ahead: 0, behind: 0, last_fetch_seconds_ago: 0 }],
        ["ahead", { state: "ahead", ahead: 1, behind: 0, last_fetch_seconds_ago: 1 }],
        ["behind", { state: "behind", ahead: 0, behind: 1, last_fetch_seconds_ago: null }],
        ["diverged", { state: "diverged", ahead: 1, behind: 1, last_fetch_seconds_ago: 12 }],
        ["off", { state: "ahead", ahead: 1, behind: 0, last_fetch_seconds_ago: 4 }],
        ["none", { state: "none", ahead: null, behind: null, last_fetch_seconds_ago: null }],
      ],
    );

    assert.deepEqual(
      active.volumes.map(({ name, inside_logbook_root }) => [name, inside_logbook_root]),
      names.map((name) => [name, name === "synced"]),
    );

    const disabled = await listVolumes({ registry, setting: { type: "off" }, openVolume });
    assert.equal(disabled.volumes.find(({ name }) => name === "off")?.sync.state, "off");
    assert.equal(disabled.volumes.find(({ name }) => name === "none")?.sync.state, "none");
    for (const git of gits.values()) {
      assert.equal(git.calls.includes("fetchRemote"), false);
      assert.equal(git.calls.includes("push"), false);
    }
  });
});

describe("volume selection", () => {
  test("requires an explicit volume when there is more than one", async () => {
    const { ports } = setup();
    await assert.rejects(
      createChange(ports, DEFAULT_SYNC_SETTING, {
        key: "HCF",
        repository: "herdr-config",
        slug: "example",
        title: "Example",
      }),
      failure("choose a volume with --volume; registered volumes: work, private"),
    );
  });

  test("creates a recorded repository's change only in its volume", async () => {
    const { ports, work, workGit, privateGit } = setup();
    work.setKeyRecord("herdr-config", "HCF");
    const result = await createChange(ports, DEFAULT_SYNC_SETTING, {
      key: "HCF",
      repository: "herdr-config",
      slug: "example",
      title: "Example",
      volume: "work",
    });
    assert.equal(result.volume, "work");
    assert.deepEqual(work.written, ["herdr-config/HCF-0001-example/spec.md", "herdr-config/HCF-0001-example/plan.md"]);
    assert.equal(workGit.commits.length, 1);
    assert.equal(privateGit.commits.length, 0);
    assert.deepEqual(privateGit.calls, []);
  });

  test("keeps a known repository in its volume and refuses a different choice", async () => {
    const { ports, privateStore } = setup();
    privateStore.setKeyRecord("pi-config", "PIC").addChange("pi-config", "PIC-0001-first");
    await assert.rejects(
      createChange(ports, DEFAULT_SYNC_SETTING, {
        key: "PIC",
        repository: "pi-config",
        slug: "next",
        title: "Next",
        volume: "work",
      }),
      failure("repository 'pi-config' belongs to volume 'private', not 'work'"),
    );
    const result = await createChange(ports, DEFAULT_SYNC_SETTING, {
      key: "PIC",
      repository: "pi-config",
      slug: "next",
      title: "Next",
    });
    assert.equal(result.volume, "private");
  });

  test("uses the only registered volume and rejects an unknown one", async () => {
    const { ports, work } = setup();
    ports.volumes = [ports.volumes[0]];
    work.setKeyRecord("nautilus-logbook", "NLO");
    const result = await createChange(ports, DEFAULT_SYNC_SETTING, {
      key: "NLO",
      repository: "nautilus-logbook",
      slug: "example",
      title: "Example",
    });
    assert.equal(result.volume, "work");
    assert.equal(work.written.length, 2);
    await assert.rejects(
      createChange(ports, DEFAULT_SYNC_SETTING, {
        key: "NLO",
        repository: "nautilus-logbook",
        slug: "other",
        title: "Other",
        volume: "missing",
      }),
      failure("unknown volume 'missing'"),
    );
  });
});

describe("combined volume snapshot", () => {
  test("lists changes with their volume and filters by volume", async () => {
    const { ports, work, privateStore } = setup();
    work.addChange("nautilus-bridge", "NBR-0001-work");
    privateStore.addChange("nautilus-logbook", "NLO-0001-private");
    const all = await list(ports);
    assert.deepEqual(
      all.records.map(({ id, volume, path, documents }) => ({
        id,
        volume,
        path,
        specPath: documents.spec.path,
      })),
      [
        {
          id: "NLO-0001",
          volume: "private",
          path: "nautilus-logbook/NLO-0001-private",
          specPath: "nautilus-logbook/NLO-0001-private/spec.md",
        },
        {
          id: "NBR-0001",
          volume: "work",
          path: "nautilus-bridge/NBR-0001-work",
          specPath: "nautilus-bridge/NBR-0001-work/spec.md",
        },
      ],
    );
    assert.deepEqual(
      (await list(ports, { volume: "work" })).records.map(({ id }) => [id]),
      [["NBR-0001"]],
    );
    await assert.rejects(list(ports, { volume: "missing" }), /unknown volume 'missing'/);
  });

  test("finds and writes a bare change ID only in its volume", async () => {
    const { ports, work, privateStore, workGit, privateGit } = setup();
    work.addChange("nautilus-bridge", "NBR-0001-work");
    privateStore.addChange("nautilus-logbook", "NLO-0001-private");
    assert.equal((await show(ports, "NLO-0001")).record.volume, "private");
    assert.equal((await show(ports, "NBR-0001")).record.volume, "work");
    const result = await writeDocument(ports, DEFAULT_SYNC_SETTING, {
      changeId: "NLO-0001",
      document: "spec",
      body: "# Updated\n",
    });
    assert.equal(result.volume, "private");
    assert.equal(workGit.commits.length, 0);
    assert.equal(privateGit.commits.length, 1);
    const workResult = await writeDocument(ports, DEFAULT_SYNC_SETTING, {
      changeId: "NBR-0001",
      document: "spec",
      body: "# Work update\n",
    });
    assert.equal(workResult.volume, "work");
    assert.equal(workGit.commits.length, 1);
    assert.equal(privateGit.commits.length, 1);
  });

  test("checks repository IDs, keys, and change IDs across volumes", async () => {
    const { ports, work, privateStore } = setup();
    work.setKeyRecord("same-repository", "NLO").addChange("same-repository", "NLO-0001-work");
    privateStore.addChange("same-repository", "NLO-0002-private");
    privateStore.setKeyRecord("other-repository", "NLO").addChange("other-repository", "NLO-0003-same-key");
    privateStore.addChange("duplicate-id", "NLO-0001-duplicate");
    const result = await check(ports);
    assert.equal(result.exitCode, 3);
    assert.ok(
      result.errors.some((error) => error.includes("repository 'same-repository' has folders in more than one volume")),
    );
    assert.ok(
      result.errors.some((error) =>
        error.includes(
          "key 'NLO' has overlapping key ranges in more than one repository: private:other-repository, work:same-repository",
        ),
      ),
    );
    assert.ok(
      result.errors.some((error) => error.includes("change ID 'NLO-0001' is used by more than one change folder")),
    );
  });

  test("does not create a change with a key that another volume's repository holds", async () => {
    const { ports, work, privateStore } = setup();
    privateStore.setKeyRecord("other-repository", "HCF").addChange("other-repository", "HCF-0001-existing");
    work.setKeyRecord("herdr-config", "HER");
    await assert.rejects(
      createChange(ports, DEFAULT_SYNC_SETTING, {
        key: "HCF",
        repository: "herdr-config",
        slug: "next",
        title: "Next",
        volume: "work",
      }),
      failure("repository 'herdr-config' uses key 'HER', not 'HCF'", "refused"),
    );
    assert.deepEqual(work.written, []);
  });

  test("next chooses the repository's volume and returns a volume-relative path", async () => {
    const { ports, privateStore } = setup();
    privateStore.setKeyRecord("pi-config", "PIC").addChange("pi-config", "PIC-0001-first");
    assert.deepEqual(await next(ports, { key: "PIC", repository: "pi-config", slug: "next" }), {
      exitCode: 0,
      key: "PIC",
      next: "PIC-0002",
      volume: "private",
      path: "pi-config/PIC-0002-next",
    });
  });
});

describe("sync by volume", () => {
  test("reads each upstream once per interval", async () => {
    const { ports, workGit, privateGit } = setup();
    await syncBeforeRead(ports, DEFAULT_SYNC_SETTING);
    await syncBeforeRead(ports, DEFAULT_SYNC_SETTING);
    assert.equal(workGit.calls.filter((call) => call === "fetchRemote").length, 1);
    assert.equal(privateGit.calls.filter((call) => call === "fetchRemote").length, 1);
  });

  test("continues after one volume fails and reports each result by name", async () => {
    const { ports, workGit, privateGit } = setup();
    workGit.unreachable = true;
    const result = await sync(ports, DEFAULT_SYNC_SETTING);
    assert.deepEqual(
      result.volumes.map(({ volume, outcome }) => [volume, outcome]),
      [
        ["work", "failed"],
        ["private", "nothing to do"],
      ],
    );
    assert.match(result.warnings[0], /volume 'work'/);
    assert.ok(privateGit.calls.includes("push"));
  });
});

describe("key add across volumes", () => {
  test("requires --volume for a new repository with more than one volume and writes only there", async () => {
    const { ports, work, privateStore, workGit, privateGit } = setup();
    await assert.rejects(
      addKey(ports, DEFAULT_SYNC_SETTING, { key: "ABC", repository: "demo" }),
      failure("choose a volume with --volume; registered volumes: work, private", "usage"),
    );
    const result = await addKey(ports, DEFAULT_SYNC_SETTING, { key: "ABC", repository: "demo", volume: "work" });
    assert.equal(result.volume, "work");
    assert.notEqual(work.keyRecordText("demo"), null);
    assert.equal(privateStore.keyRecordText("demo"), null);
    assert.equal(workGit.commits.length, 1);
    assert.equal(privateGit.commits.length, 0);
  });

  test("refuses a key held in another volume", async () => {
    const { ports, work, privateGit } = setup();
    work.setKeyRecord("demo", "ABC");
    await assert.rejects(
      addKey(ports, DEFAULT_SYNC_SETTING, { key: "ABC", repository: "other", volume: "private" }),
      failure("repository key 'ABC' is already held by work:demo", "refused"),
    );
    assert.equal(privateGit.commits.length, 0);
  });
});

describe("prerequisite rewrite after a key change", () => {
  test("reports a volume that cannot push as a warning, removes its commit, and keeps its old IDs resolving", async () => {
    const { ports, privateStore, work, privateGit, workGit } = setup();
    privateStore.setKeyRecord("demo", "ABC").addChange("demo", "ABC-0001-one");
    work.setKeyRecord("tool", "TOL").addChange("tool", "TOL-0001-dependent", {
      ...APPROVED,
      spec: "status: done\napproved: 2026-11-01\nprerequisites: ABC-0001",
      tasks: "status: approved\napproved: 2026-11-01",
    });
    const before = work.text("tool/TOL-0001-dependent/spec.md");
    workGit.rejectPushes = 1;
    workGit.conflict = true;
    workGit.onUndo = () => void work.setDocument("tool", "TOL-0001-dependent", "spec", before!);

    const result = await changeRepositoryKey(ports, DEFAULT_SYNC_SETTING, { key: "XYZ", repository: "demo" });
    assert.deepEqual(result.rewritten, []);
    assert.equal(result.warnings.length, 1);
    assert.match(
      result.warnings[0],
      /^cannot rewrite the prerequisites in volume 'work': the prerequisites keep their former IDs: /,
    );
    assert.deepEqual(
      privateGit.commits.map(({ message }) => message),
      ["🔧 chore(logbook): change key ABC to XYZ for demo"],
    );
    assert.deepEqual(workGit.commits, []);
    assert.equal(work.text("tool/TOL-0001-dependent/spec.md"), before);

    const dependent = (await show(ports, "TOL-0001")).record;
    assert.deepEqual(dependent.prerequisites, [{ id: "ABC-0001", status: "draft" }]);
    assert.equal(dependent.documents.spec.status, "done");
    assert.equal((await show(ports, "ABC-0001")).record.id, "XYZ-0001");
    assert.deepEqual((await check(ports)).errors, []);
  });
});

describe("cross-volume references", () => {
  /** Volume `a` holds `AAA-0001` and `AAA-0002` in `ra`; volume `b` holds `BBB-0001` in `rb`. */
  function volumes(): { ports: VolumePorts; a: MemoryStore; b: MemoryStore; aGit: FakeGit; bGit: FakeGit } {
    const a = new MemoryStore("a")
      .setKeyRecord("ra", "AAA")
      .addChange("ra", "AAA-0001-x")
      .addChange("ra", "AAA-0002-y");
    const b = new MemoryStore("b").setKeyRecord("rb", "BBB").addChange("rb", "BBB-0001-z");
    const aGit = new FakeGit();
    const bGit = new FakeGit();
    const ports = {
      rootStore: new MemoryStore("root"),
      volumes: [
        { name: "a", store: a, git: aGit },
        { name: "b", store: b, git: bGit },
      ],
    };
    return { ports, a, b, aGit, bGit };
  }

  /** A refusal with `invalid-document` whose message names exactly these references. */
  function refused(...references: string[]): (error: unknown) => boolean {
    return (error) => {
      assert.ok(error instanceof LogbookError);
      assert.equal(error.code, "invalid-document");
      const named = error.message.split("\n").slice(1);
      assert.equal(named.length, references.length, error.message);
      references.forEach((reference, index) => assert.ok(named[index].includes(reference), error.message));
      return true;
    };
  }

  const write = (ports: VolumePorts, body: string, changeId = "AAA-0001", fix?: string) =>
    writeDocument(ports, DEFAULT_SYNC_SETTING, {
      changeId,
      document: "spec",
      body,
      ...(fix === undefined ? {} : { fix }),
    });

  test("write refuses a body that names a change in another volume and changes nothing", async () => {
    const { ports, a, aGit } = volumes();
    const before = a.text("ra/AAA-0001-x/spec.md");
    await assert.rejects(
      write(ports, "# Follow BBB-0001\n"),
      refused("ra/AAA-0001-x/spec.md: body names change 'BBB-0001' in volume 'b'"),
    );
    assert.equal(a.text("ra/AAA-0001-x/spec.md"), before);
    assert.deepEqual(aGit.commits, []);
  });

  test("write accepts a same-volume ID and an ID of no change", async () => {
    const { ports, a, aGit } = volumes();
    await write(ports, "# After AAA-0002 and ZZZ-0009\n");
    assert.match(a.text("ra/AAA-0001-x/spec.md")!, /AAA-0002 and ZZZ-0009/);
    assert.equal(aGit.commits.length, 1);
  });

  test("write refuses a former ID of a change in another volume after its key change", async () => {
    const { ports, a } = volumes();
    await changeRepositoryKey(ports, DEFAULT_SYNC_SETTING, { key: "NEW", repository: "rb" });
    const before = a.text("ra/AAA-0001-x/spec.md");
    await assert.rejects(
      write(ports, "# Follow BBB-0001\n"),
      refused("body names change 'NEW-0001' (written 'BBB-0001') in volume 'b'"),
    );
    await assert.rejects(write(ports, "# Follow NEW-0001\n"), refused("body names change 'NEW-0001' in volume 'b'"));
    assert.equal(a.text("ra/AAA-0001-x/spec.md"), before);
  });

  test("a small fix to a done change that already names a change in another volume is written", async () => {
    const { ports, a, aGit } = volumes();
    a.addChange("ra", "AAA-0003-done", {
      spec: "status: done\napproved: 2026-11-01",
      plan: "status: approved\napproved: 2026-11-01",
      tasks: "status: approved\napproved: 2026-11-01",
    });
    a.setDocument("ra", "AAA-0003-done", "spec", "---\nstatus: done\napproved: 2026-11-01\n---\n\n# Follow BBB-0001\n");
    await write(ports, "# Follow BBB-0001, fixed\n", "AAA-0003", "fix a typo");
    assert.match(a.text("ra/AAA-0003-done/spec.md")!, /^---\nstatus: done\n[\s\S]*# Follow BBB-0001, fixed\n$/);
    assert.equal(aGit.commits.length, 1);
  });

  test("new refuses a title that names a change in another volume and uses no folder or number", async () => {
    const { ports, a, aGit } = volumes();
    const nextBefore = await next(ports, { key: "AAA" });
    await assert.rejects(
      createChange(ports, DEFAULT_SYNC_SETTING, {
        key: "AAA",
        repository: "ra",
        slug: "s",
        title: "Follow BBB-0001",
        volume: "a",
      }),
      refused(
        "ra/AAA-0003-s/spec.md: body names change 'BBB-0001' in volume 'b'",
        "ra/AAA-0003-s/plan.md: body names change 'BBB-0001' in volume 'b'",
      ),
    );
    assert.equal(a.text("ra/AAA-0003-s/spec.md"), null);
    assert.deepEqual(await next(ports, { key: "AAA" }), nextBefore);
    assert.deepEqual(aGit.commits, []);
  });

  test("prerequisites refuses a change in another volume and keeps the change as it was", async () => {
    const { ports, a, aGit } = volumes();
    a.addChange("ra", "AAA-0004-approved", { ...APPROVED, spec: `${APPROVED.spec}\nprerequisites: AAA-0002` });
    const before = a.text("ra/AAA-0004-approved/spec.md");
    const planBefore = a.text("ra/AAA-0004-approved/plan.md");
    await assert.rejects(
      prerequisites(ports, DEFAULT_SYNC_SETTING, { changeId: "AAA-0004", prerequisites: ["BBB-0001"] }),
      refused("ra/AAA-0004-approved/spec.md: field prerequisites names change 'BBB-0001' in volume 'b'"),
    );
    assert.equal(a.text("ra/AAA-0004-approved/spec.md"), before);
    assert.equal(a.text("ra/AAA-0004-approved/plan.md"), planBefore);
    assert.deepEqual(aGit.commits, []);

    await prerequisites(ports, DEFAULT_SYNC_SETTING, { changeId: "AAA-0001", prerequisites: ["AAA-0002"] });
    assert.match(a.text("ra/AAA-0001-x/spec.md")!, /\nprerequisites: AAA-0002\n/);
    await prerequisites(ports, DEFAULT_SYNC_SETTING, { changeId: "AAA-0001", prerequisites: [] });
    assert.doesNotMatch(a.text("ra/AAA-0001-x/spec.md")!, /prerequisites/);
    assert.equal(aGit.commits.length, 2);
  });

  test("a key change keeps a reference an open change already held, and a second one is refused alone", async () => {
    const { ports, a, b, aGit } = volumes();
    // Written before the rule.
    a.setDocument("ra", "AAA-0001-x", "spec", "---\nstatus: draft\n---\n\n# Follow BBB-0001\n");
    const result = await changeRepositoryKey(ports, DEFAULT_SYNC_SETTING, { key: "NEW", repository: "rb" });
    assert.deepEqual(result.warnings, []);
    assert.match(b.keyRecordText("rb")!, /key = "NEW"/);

    await assert.rejects(
      writeDocument(ports, DEFAULT_SYNC_SETTING, {
        changeId: "AAA-0001",
        document: "plan",
        body: "# Plan\n\nNEW-0001\n",
      }),
      refused("ra/AAA-0001-x/plan.md: body names change 'NEW-0001' in volume 'b'"),
    );
    assert.equal(a.text("ra/AAA-0001-x/plan.md"), "---\nstatus: draft\n---\n\n# Document\n");
    assert.deepEqual(aGit.commits, []);
  });
});
