import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  CHANGE_ID,
  CHANGE_NAME,
  changeIdTokens,
  CommandError,
  KEY,
  TICKET,
  type DocumentKind,
} from "../src/domain/change.ts";
import { failure } from "./helpers/errors.ts";
import { documentFields, joinDocument, removeField, setBody, setField, splitDocument } from "../src/domain/document.ts";
import {
  abandon,
  approve,
  claimChange,
  markDone,
  newChange,
  queueChange,
  recordFields,
  releaseChange,
  rewritePrerequisites,
  setPrerequisites,
  unqueueChange,
  writeBody,
  type ChangeTexts,
} from "../src/domain/edits.ts";
import { parseFrontmatter } from "../src/domain/frontmatter.ts";
import { changeKey, keyHolders, type KeyRecord } from "../src/domain/key-record.ts";
import {
  abandonMessage,
  approveMessage,
  claimMessage,
  doneMessage,
  draftMessage,
  fixMessage,
  newChangeMessage,
  prerequisitesMessage,
  queueMessage,
  recordMessage,
  releaseMessage,
  unqueueMessage,
} from "../src/domain/messages.ts";
import {
  changeIdsOf,
  changePath,
  changeRecord,
  currentIdOf,
  findChange,
  formerIdsOf,
  nextChangeId,
  requireRecordedKey,
  requireRepositoryId,
  requireSlug,
  resolveChangeId,
} from "../src/domain/records.ts";
import { stripRemoteCredentials } from "../src/domain/remote-location.ts";
import type { ChangeFolder, DocumentRead, Snapshot } from "../src/domain/snapshot.ts";
import { crossVolumeReferences } from "../src/domain/cross-volume.ts";
import { checkLogbook, validateDocument, validateImplementationFields } from "../src/domain/validation.ts";

// Pure domain rules on literals, without temporary folders.

const LABEL = "changes/repo/ABC-0001-x/spec.md";

function text(frontmatter: string): DocumentRead {
  return { type: "text", text: `---\n${frontmatter}\n---\n` };
}

function validate(kind: DocumentKind, frontmatter: string): string[] {
  const errors: string[] = [];
  validateDocument(LABEL, kind, text(frontmatter), errors);
  return errors;
}

function implementationErrors(values: Record<string, string>): string[] {
  const errors: string[] = [];
  validateImplementationFields(LABEL, values, errors);
  return errors;
}

type Documents = Partial<Record<DocumentKind, string>>;

function folder(name: string, documents: Documents = { spec: "status: draft", plan: "status: draft" }): ChangeFolder {
  const read = (kind: DocumentKind): DocumentRead =>
    documents[kind] === undefined ? { type: "missing" } : text(documents[kind]);
  return {
    name,
    entries: Object.keys(documents)
      .sort()
      .map((kind) => ({ name: `${kind}.md`, isFile: true })),
    documents: { spec: read("spec"), plan: read("plan"), tasks: read("tasks") },
  };
}

/** A snapshot of one volume. Each repository gets a key record with one open range from 1 of the first key its folders use. */
function snapshot(repositories: Record<string, ChangeFolder[]>): Snapshot {
  return {
    root: "/logbook",
    rootExists: true,
    rootFolders: [],
    volumes: [{ name: "private", exists: true, isGitRepository: true }],
    repositories: Object.entries(repositories).map(([name, changes]) => {
      const key = changes
        .map((change) => /^([A-Z][A-Z0-9]{2,4})-/.exec(change.name)?.[1])
        .filter(Boolean)
        .sort()[0];
      return { volume: "private", name, changes, ...(key ? { keyRecord: { key, ranges: [{ key, first: 1 }] } } : {}) };
    }),
  };
}

function changeErrors(documents: Documents): string[] {
  return checkLogbook(snapshot({ repo: [folder("ABC-0001-x", documents)] })).errors;
}

describe("frontmatter", () => {
  test("parses key: value lines and skips blank lines", () => {
    const result = parseFrontmatter(LABEL, "---\r\nstatus: draft\r\n\r\nticket:  ABC-1 \r\n---\r\n# Title\n");
    assert.deepEqual(result.errors, []);
    assert.deepEqual({ ...result.values }, { status: "draft", ticket: "ABC-1" });
  });

  test("requires the opening and closing ---", () => {
    assert.deepEqual(parseFrontmatter(LABEL, "status: draft\n"), {
      values: null,
      errors: [`${LABEL}: missing frontmatter opening '---'`],
    });
    assert.deepEqual(parseFrontmatter(LABEL, "---\nstatus: draft\n"), {
      values: null,
      errors: [`${LABEL}: missing frontmatter closing '---'`],
    });
  });

  test("reports lines without a colon, invalid keys, empty values, and duplicates", () => {
    const result = parseFrontmatter(
      LABEL,
      "---\nno colon\nBad_Key: x\n9key: x\nempty:\nstatus: draft\nstatus: done\n---\n",
    );
    assert.deepEqual(result.errors, [
      `${LABEL}:2: expected a key: value line`,
      `${LABEL}:3: invalid frontmatter field`,
      `${LABEL}:4: invalid frontmatter field`,
      `${LABEL}:5: invalid frontmatter field`,
      `${LABEL}:7: duplicate field 'status'`,
    ]);
    assert.deepEqual({ ...result.values }, { status: "draft" });
  });

  test("reports a document that cannot be read", () => {
    const errors: string[] = [];
    const values = validateDocument(LABEL, "spec", { type: "unreadable", error: "TypeError: bad" }, errors);
    assert.equal(values, null);
    assert.deepEqual(errors, [`cannot read ${LABEL}: TypeError: bad`]);
  });
});

describe("remote locations", () => {
  test("strips HTTP credentials and leaves other remote forms unchanged", () => {
    assert.equal(stripRemoteCredentials("https://user:token@example.com/a/b.git"), "https://example.com/a/b.git");
    assert.equal(stripRemoteCredentials("http://user@example.com/a/b.git"), "http://example.com/a/b.git");
    assert.equal(stripRemoteCredentials("https://example.com/a/b.git"), "https://example.com/a/b.git");
    assert.equal(stripRemoteCredentials("git@github.com:a/b.git"), "git@github.com:a/b.git");
    assert.equal(stripRemoteCredentials("ssh://git@host:2222/a/b.git"), "ssh://git@host:2222/a/b.git");
  });
});

describe("implementation fields", () => {
  const remote = "https://example.com/a.git";

  test("accepts each remote form with a branch", () => {
    for (const form of [
      remote,
      "ssh://example.com/a.git",
      "ssh://git@example.com/a.git",
      "git@example.com:team/a.git",
    ]) {
      assert.deepEqual(implementationErrors({ remote: form, branch: "main" }), [], form);
    }
  });

  test("requires a branch with a remote, and accepts a branch without a remote", () => {
    assert.deepEqual(implementationErrors({ remote }), [`${LABEL}: remote requires branch`]);
    assert.deepEqual(implementationErrors({ branch: "main" }), []);
  });

  test("accepts a lowercase harness type of at most 32 characters", () => {
    for (const harnessType of ["pi", "claude", "codex-2", `a${"b".repeat(31)}`]) {
      assert.deepEqual(implementationErrors({ "harness-type": harnessType }), [], harnessType);
    }
  });

  test("rejects a harness type of another form", () => {
    for (const harnessType of ["Pi", "2pi", "pi_x", "", `a${"b".repeat(32)}`]) {
      assert.deepEqual(
        implementationErrors({ "harness-type": harnessType }),
        [`${LABEL}: harness-type must be a lowercase name (a-z, 0-9, -), at most 32 characters: ${harnessType}`],
        harnessType,
      );
    }
  });

  test("accepts one-token harness model forms", () => {
    for (const harnessModel of ["anthropic/claude-sonnet-4.5", "opus"]) {
      assert.deepEqual(implementationErrors({ "harness-model": harnessModel }), [], harnessModel);
    }
  });

  test("rejects harness models with another form", () => {
    for (const harnessModel of ["a b", "", `a${"b".repeat(100)}`, "a\u0001b", "none"]) {
      assert.deepEqual(
        implementationErrors({ "harness-model": harnessModel }),
        [
          `${LABEL}: harness-model must be one token of 1–100 non-whitespace, non-control characters and must not be 'none': ${harnessModel}`,
        ],
        harnessModel,
      );
    }
  });

  test("accepts only yes for review requests", () => {
    assert.deepEqual(implementationErrors({ "review-request": "yes" }), []);
    assert.deepEqual(implementationErrors({ "review-request": "no" }), [`${LABEL}: review-request must be yes: no`]);
  });

  test("allows the harness type only in spec.md", () => {
    assert.deepEqual(validate("spec", "status: draft\nharness-type: pi"), []);
    for (const kind of ["plan", "tasks"] as const) {
      assert.deepEqual(
        validate(kind, "status: draft\nharness-type: pi"),
        [`${LABEL}: unknown frontmatter field 'harness-type'`],
        kind,
      );
    }
  });

  test("pairs the merge request with its status, remote, and branch", () => {
    assert.deepEqual(
      implementationErrors({ "merge-request": "https://example.com/mr/1", "merge-request-status": "open" }),
      [`${LABEL}: merge-request requires remote and branch`],
    );
    assert.deepEqual(
      implementationErrors({
        branch: "main",
        "merge-request": "https://example.com/mr/1",
        "merge-request-status": "open",
      }),
      [`${LABEL}: merge-request requires remote and branch`],
    );
    assert.deepEqual(implementationErrors({ remote, branch: "main", "merge-request": "https://example.com/mr/1" }), [
      `${LABEL}: merge-request requires merge-request-status`,
    ]);
    assert.deepEqual(implementationErrors({ remote, branch: "main", "merge-request-status": "open" }), [
      `${LABEL}: merge-request-status requires merge-request`,
    ]);
  });

  test("accepts only the merge request statuses", () => {
    const values = { remote, branch: "main", "merge-request": "https://example.com/mr/1" };
    for (const status of ["draft", "open", "merged", "closed"]) {
      assert.deepEqual(implementationErrors({ ...values, "merge-request-status": status }), []);
    }
    assert.deepEqual(implementationErrors({ ...values, "merge-request-status": "pending" }), [
      `${LABEL}: merge-request-status must be one of closed, draft, merged, open`,
    ]);
  });

  test("rejects remotes with credentials, a query, a fragment, or another form", () => {
    const message = `${LABEL}: remote must be an https://, ssh://, or user@host:path URL without credentials, query, or fragment`;
    for (const form of [
      "https://user@example.com/a.git",
      "ssh://user:secret@example.com/a.git",
      "https://example.com/a.git?token=x",
      "https://example.com/a.git#main",
      "git@example.com:team/a.git?x=1",
      "http://example.com/a.git",
      "example.com/a.git",
    ]) {
      assert.deepEqual(implementationErrors({ remote: form, branch: "main" }), [message], form);
    }
  });

  test("requires an https merge request without user information", () => {
    const values = { remote, branch: "main", "merge-request-status": "open" };
    for (const mergeRequest of ["http://example.com/mr/1", "https://user@example.com/mr/1"]) {
      assert.deepEqual(implementationErrors({ ...values, "merge-request": mergeRequest }), [
        `${LABEL}: merge-request must be an https:// URL without user information`,
      ]);
    }
  });

  test("rejects invalid branch names", () => {
    const message = `${LABEL}: branch must not contain spaces or '..', start with '-' or '/', or end with '/' or '.lock'`;
    for (const branch of ["a b", "a..b", "-a", "/a", "a/", "a.lock"]) {
      assert.deepEqual(implementationErrors({ remote, branch }), [message], branch);
    }
    assert.deepEqual(implementationErrors({ remote, branch: "feat/NLO-0008-x" }), []);
  });

  test("allows implementation fields only in the specification", () => {
    assert.deepEqual(validate("plan", "status: draft\nremote: https://example.com/a.git"), [
      `${LABEL}: unknown frontmatter field 'remote'`,
    ]);
    for (const field of ["harness-model: opus", "review-request: yes"]) {
      assert.deepEqual(validate("plan", `status: draft\n${field}`), [
        `${LABEL}: unknown frontmatter field '${field.split(":")[0]}'`,
      ]);
    }
  });
});

describe("prerequisites and workflow fields", () => {
  const SPEC = "volume 'private': repo/ABC-0001-x/spec.md";
  const errorsOf = (frontmatter: string) =>
    changeErrors({ spec: `status: draft\n${frontmatter}`, plan: "status: draft" });
  const other = folder("ABC-0002-y");

  test("reports each wrong prerequisite with its own error", () => {
    assert.deepEqual(errorsOf("prerequisites: nlo-1"), [
      `${SPEC}: prerequisite 'nlo-1' is not a change ID (expected <KEY>-<NNNN>, separated by a comma and a space)`,
    ]);
    const twice = checkLogbook(
      snapshot({
        repo: [
          folder("ABC-0001-x", { spec: "status: draft\nprerequisites: ABC-0002, ABC-0002", plan: "status: draft" }),
          other,
        ],
      }),
    );
    assert.deepEqual(twice.errors, [`${SPEC}: prerequisite 'ABC-0002' is listed twice`]);
    assert.deepEqual(errorsOf("prerequisites: ABC-0001"), [`${SPEC}: prerequisite 'ABC-0001' is the change itself`]);
  });

  test("accepts a prerequisite that is another change", () => {
    const result = checkLogbook(
      snapshot({
        repo: [folder("ABC-0001-x", { spec: "status: draft\nprerequisites: ABC-0002", plan: "status: draft" }), other],
      }),
    );
    assert.deepEqual(result.errors, []);
  });

  test("checks queue and machine workflow fields", () => {
    assert.deepEqual(
      validate("spec", "status: draft\nqueued: yes\nclaimed-by: laptop-1.home\ntarget-machine: laptop-2"),
      [],
    );
    assert.deepEqual(validate("spec", "status: draft\nqueued: no"), [`${LABEL}: queued must be yes`]);
    const machine = `${LABEL}: claimed-by must be lowercase letters, digits, dots, and hyphens, start with a letter or digit, and have at most 63 characters`;
    for (const name of ["Laptop_1", "a".repeat(64), "-laptop", ".laptop"]) {
      assert.deepEqual(validate("spec", `status: draft\nclaimed-by: ${name}`), [machine], name);
    }
    assert.deepEqual(validate("spec", `status: draft\nclaimed-by: ${"a".repeat(63)}`), []);

    const targetMachine = `${LABEL}: target-machine must be lowercase letters, digits, dots, and hyphens, start with a letter or digit, and have at most 63 characters`;
    assert.deepEqual(validate("spec", "status: draft\nqueued: yes\ntarget-machine: Laptop_1"), [targetMachine]);
    assert.deepEqual(validate("spec", "status: draft\ntarget-machine: laptop-1"), [
      `${LABEL}: target-machine requires queued: yes`,
    ]);
    assert.deepEqual(validate("spec", `status: draft\nqueued: yes\ntarget-machine: ${"a".repeat(63)}`), []);
  });

  test("allows workflow fields only in the specification", () => {
    assert.deepEqual(validate("plan", "status: draft\nqueued: yes\ntarget-machine: laptop-1"), [
      `${LABEL}: unknown frontmatter field 'queued'`,
      `${LABEL}: unknown frontmatter field 'target-machine'`,
    ]);
    assert.deepEqual(
      validate("tasks", "status: draft\nprerequisites: ABC-0002\nclaimed-by: laptop-1\ntarget-machine: laptop-1"),
      [
        `${LABEL}: unknown frontmatter field 'prerequisites'`,
        `${LABEL}: unknown frontmatter field 'claimed-by'`,
        `${LABEL}: unknown frontmatter field 'target-machine'`,
      ],
    );
  });

  const graph = (prerequisites: Record<string, string>) =>
    checkLogbook(
      snapshot({
        repo: Object.entries(prerequisites).map(([name, value]) =>
          folder(name, {
            spec: value ? `status: draft\nprerequisites: ${value}` : "status: draft",
            plan: "status: draft",
          }),
        ),
      }),
    ).errors;

  test("reports a prerequisite that no change has", () => {
    assert.deepEqual(errorsOf("prerequisites: NLO-9999"), [
      `${SPEC}: prerequisite 'NLO-9999' is not a change in the Logbook`,
    ]);
  });

  test("reports each cycle once with its changes in order", () => {
    assert.deepEqual(graph({ "ABC-0001-a": "ABC-0002", "ABC-0002-b": "ABC-0001" }), [
      "volume private: prerequisites form a cycle: ABC-0001 -> ABC-0002 -> ABC-0001",
    ]);
    assert.deepEqual(graph({ "ABC-0001-a": "ABC-0002", "ABC-0002-b": "ABC-0003", "ABC-0003-c": "ABC-0001" }), [
      "volume private: prerequisites form a cycle: ABC-0001 -> ABC-0002 -> ABC-0003 -> ABC-0001",
    ]);
    assert.deepEqual(graph({ "ABC-0001-a": "ABC-0003", "ABC-0002-b": "ABC-0003", "ABC-0003-c": "ABC-0002" }), [
      "volume private: prerequisites form a cycle: ABC-0002 -> ABC-0003 -> ABC-0002",
    ]);
  });

  test("reports the same cycle when an edge outside it goes away", () => {
    const loop = { "ABC-0002-b": "ABC-0003", "ABC-0003-c": "ABC-0004", "ABC-0004-d": "ABC-0002, ABC-0003" };
    const expected = ["volume private: prerequisites form a cycle: ABC-0002 -> ABC-0003 -> ABC-0004 -> ABC-0002"];
    assert.deepEqual(graph({ "ABC-0001-a": "ABC-0004", ...loop }), expected);
    assert.deepEqual(graph({ "ABC-0001-a": "", ...loop }), expected);
  });

  test("passes a chain without a cycle and a Logbook without the field", () => {
    assert.deepEqual(graph({ "ABC-0001-a": "", "ABC-0002-b": "ABC-0001", "ABC-0003-c": "ABC-0001, ABC-0002" }), []);
    assert.deepEqual(graph({ "ABC-0001-a": "", "ABC-0002-b": "" }), []);
  });
});

describe("statuses, approval, and reasons", () => {
  test("accepts each document's statuses", () => {
    assert.deepEqual(validate("spec", "status: draft"), []);
    assert.deepEqual(validate("spec", "status: done\napproved: 2026-11-01"), []);
    assert.deepEqual(validate("spec", "status: abandoned\nreason: dropped"), []);
    assert.deepEqual(validate("plan", "status: done\napproved: 2026-11-01"), [
      `${LABEL}: invalid or missing status; expected one of approved, draft`,
    ]);
    assert.deepEqual(validate("tasks", "approved: 2026-11-01"), [
      `${LABEL}: invalid or missing status; expected one of approved, draft`,
      `${LABEL}: approved is only allowed when status is approved or done`,
    ]);
  });

  test("requires a valid approval date exactly when approved or done", () => {
    assert.deepEqual(validate("spec", "status: approved"), [`${LABEL}: status 'approved' requires approved date`]);
    assert.deepEqual(validate("spec", "status: draft\napproved: 2026-11-01"), [
      `${LABEL}: approved is only allowed when status is approved or done`,
    ]);
    for (const date of ["2026-02-30", "2026-2-1", "yesterday"]) {
      assert.deepEqual(validate("spec", `status: approved\napproved: ${date}`), [
        `${LABEL}: approved must be a valid YYYY-MM-DD date`,
      ]);
    }
  });

  test("requires a reason exactly when abandoned", () => {
    assert.deepEqual(validate("spec", "status: abandoned"), [`${LABEL}: abandoned status requires a reason`]);
    assert.deepEqual(validate("spec", "status: draft\nreason: none"), [
      `${LABEL}: reason is only allowed when status is abandoned`,
    ]);
    assert.deepEqual(validate("plan", "status: draft\nreason: none"), [`${LABEL}: unknown frontmatter field 'reason'`]);
  });

  test("keeps the specification and plan approval together", () => {
    assert.deepEqual(changeErrors({ spec: "status: approved\napproved: 2026-11-01", plan: "status: draft" }), [
      "volume 'private': specification and plan approval states differ in repo/ABC-0001-x",
    ]);
    assert.deepEqual(
      changeErrors({ spec: "status: approved\napproved: 2026-11-01", plan: "status: approved\napproved: 2026-11-02" }),
      ["volume 'private': specification and plan approval dates differ in repo/ABC-0001-x"],
    );
    assert.deepEqual(
      changeErrors({ spec: "status: abandoned\nreason: x", plan: "status: approved\napproved: 2026-11-01" }),
      [],
    );
  });

  test("requires an approved specification and plan for an approved task list", () => {
    assert.deepEqual(
      changeErrors({ spec: "status: draft", plan: "status: draft", tasks: "status: approved\napproved: 2026-11-01" }),
      ["volume 'private': task list requires an approved specification and plan in repo/ABC-0001-x"],
    );
    assert.deepEqual(changeErrors({ spec: "status: draft", plan: "status: draft", tasks: "status: draft" }), []);
    const approved = { spec: "status: approved\napproved: 2026-11-01", plan: "status: approved\napproved: 2026-11-01" };
    assert.deepEqual(changeErrors({ ...approved, tasks: "status: draft" }), []);
  });

  test("requires an approved task list for done", () => {
    const done = { spec: "status: done\napproved: 2026-11-01", plan: "status: approved\napproved: 2026-11-01" };
    assert.deepEqual(changeErrors(done), [
      "volume 'private': done specification requires an approved task list in repo/ABC-0001-x",
    ]);
    assert.deepEqual(changeErrors({ ...done, tasks: "status: draft" }), [
      "volume 'private': done specification requires an approved task list in repo/ABC-0001-x",
    ]);
    assert.deepEqual(changeErrors({ ...done, tasks: "status: approved\napproved: 2026-11-02" }), []);
  });
});

describe("tickets, keys, change IDs, and folders", () => {
  test("checks the ticket form only in the specification", () => {
    assert.deepEqual(validate("spec", "status: draft\nticket: ABC-12"), []);
    for (const ticket of ["abc-12", "ABC12", "1BC-12", "ABC-"]) {
      assert.deepEqual(
        validate("spec", `status: draft\nticket: ${ticket}`),
        [`${LABEL}: ticket must look like ABC-123`],
        ticket,
      );
    }
    assert.deepEqual(validate("tasks", "status: draft\nticket: ABC-12"), [
      `${LABEL}: unknown frontmatter field 'ticket'`,
    ]);
  });

  test("matches keys, change IDs, and change folder names", () => {
    for (const key of ["ABC", "N2X", "ABCD", "ABCDE"]) assert.ok(KEY.test(key), key);
    for (const key of ["A", "AB", "N2", "ABCDEF", "2AB", "ab"]) assert.ok(!KEY.test(key), key);
    for (const id of ["NLO-0008", "NBR-0001", "NBRI-0001", "NBRID-0001"]) assert.ok(CHANGE_ID.test(id), id);
    for (const id of ["NLO-8", "NB-0001", "NBRIDG-0001"]) assert.ok(!CHANGE_ID.test(id), id);
    for (const name of ["NLO-0008-hexagonal-architecture", "NBR-0001-x", "NBRI-0001-x", "NBRID-0001-x"]) {
      assert.ok(CHANGE_NAME.test(name), name);
    }
    for (const name of ["NLO-0008", "NLO-0008-Bad", "NLO-0008-bad_slug", "nlo-0008-x", "NB-0001-x", "NBRIDG-0001-x"]) {
      assert.ok(!CHANGE_NAME.test(name), name);
    }
  });

  test("finds change IDs on word boundaries anywhere in a text, code blocks included", () => {
    const body = "# Follow BBB-0001\n\nSee BBB-0001 and (AAA-0002).\n\n```sh\nlogbook show CCC-0003\n```\n";
    assert.deepEqual(changeIdTokens(body), ["BBB-0001", "AAA-0002", "CCC-0003"]);
    assert.deepEqual(changeIdTokens("XBBB-00012 BBB-001 bbb-0001 BBB-00011 BBB_0001"), []);
    assert.deepEqual(changeIdTokens("no IDs here"), []);
    assert.ok(CHANGE_ID.test("BBB-0001"));
    assert.ok(!CHANGE_ID.test("See BBB-0001"));
  });

  test("checks repository IDs and slugs", () => {
    requireRepositoryId("nautilus-logbook");
    requireSlug("hexagonal-architecture");
    assert.throws(() => requireRepositoryId("Nautilus"), CommandError);
    assert.throws(() => requireSlug("a--b"), CommandError);
    assert.equal(changePath("nautilus-logbook", "NLO-0008", "x"), "nautilus-logbook/NLO-0008-x");
  });

  test("reports invalid folder names, number 0000, and repository folder names", () => {
    const result = checkLogbook(snapshot({ Bad_Repo: [folder("bad"), folder("ABC-0000-zero")] }));
    assert.deepEqual(result.errors, [
      "volume 'private': invalid repository folder name: Bad_Repo (expected lowercase kebab-case)",
      "volume 'private': invalid change folder name: Bad_Repo/bad (expected <KEY>-<NNNN>-<lowercase-kebab-case-slug>)",
      "volume 'private': invalid change folder number in Bad_Repo/ABC-0000-zero: numbering starts at 0001",
    ]);
  });

  test("reports missing required documents", () => {
    assert.deepEqual(changeErrors({ plan: "status: draft" }), [
      "volume 'private': missing required document: repo/ABC-0001-x/spec.md",
    ]);
  });

  test("reports duplicate change IDs in two repository folders", () => {
    const result = checkLogbook(
      snapshot({
        "repo-a": [folder("ABC-0001-one"), folder("ABC-0001-two")],
        "repo-b": [folder("XYZ-0002-elsewhere")],
      }),
    );
    assert.deepEqual(result.errors, [
      "volume private: change ID 'ABC-0001' is used by more than one change folder: private:repo-a/ABC-0001-one, private:repo-a/ABC-0001-two",
    ]);
  });
});

describe("key records in check", () => {
  test("reports a repository folder without a key record and a malformed key record", () => {
    const logbook = recorded({ plain: [folder("ABC-0001-x")], broken: [] }, {});
    logbook.repositories.find((repository) => repository.name === "broken")!.keyRecordError =
      "the record has no key range";
    assert.deepEqual(checkLogbook(logbook).errors, [
      "volume 'private': repository folder 'plain' has no key record; add one with: logbook key add <KEY> --repo plain",
      "volume 'private': invalid key record broken/repository.toml: the record has no key range",
    ]);
  });

  test("reports one key with overlapping key ranges in two repositories", () => {
    const logbook = recorded(
      { "repo-a": [], "repo-b": [] },
      {
        "repo-a": openRecord("ABC"),
        "repo-b": {
          key: "XYZ",
          ranges: [
            { key: "ABC", first: 4, last: 6 },
            { key: "XYZ", first: 1 },
          ],
        },
      },
    );
    assert.deepEqual(checkLogbook(logbook).errors, [
      "volume private: key 'ABC' has overlapping key ranges in more than one repository: private:repo-a, private:repo-b",
    ]);
  });

  test("accepts ranges of one key that do not overlap", () => {
    const logbook = recorded(
      { "repo-a": [folder("ABC-0001-x")], "repo-b": [folder("ABC-0004-y")] },
      {
        "repo-a": {
          key: "NEW",
          ranges: [
            { key: "ABC", first: 1, last: 3 },
            { key: "NEW", first: 1 },
          ],
        },
        "repo-b": openRecord("ABC", 4),
      },
    );
    assert.deepEqual(checkLogbook(logbook).errors, []);
  });

  test("reports a change folder outside its repository's key ranges", () => {
    const logbook = recorded({ demo: [folder("ABC-0002-x"), folder("XYZ-0001-y")] }, { demo: openRecord("ABC", 3) });
    assert.deepEqual(checkLogbook(logbook).errors, [
      "volume 'private': change folder demo/ABC-0002-x is outside the key ranges of repository 'demo'",
      "volume 'private': change folder demo/XYZ-0001-y is outside the key ranges of repository 'demo'",
    ]);
  });

  test("passes a volume where every repository has a valid key record", () => {
    const logbook = recorded(
      { demo: [folder("ABC-0001-x")], empty: [] },
      { demo: openRecord("ABC"), empty: openRecord("EMP") },
    );
    assert.deepEqual(checkLogbook(logbook), { errors: [], warnings: [] });
  });
});

/** A snapshot whose repositories have these key records, by repository name. */
function recorded(
  repositories: Record<string, ChangeFolder[]>,
  records: Record<string, KeyRecord>,
  volume = "private",
): Snapshot {
  const logbook = snapshot(repositories);
  for (const repository of logbook.repositories) {
    repository.volume = volume;
    if (records[repository.name]) repository.keyRecord = records[repository.name];
    else delete repository.keyRecord;
  }
  return logbook;
}

function openRecord(key: string, first = 1): KeyRecord {
  return { key, ranges: [{ key, first }] };
}

describe("next change IDs", () => {
  test("gives the highest number used with a key plus 1, skipping gaps and ignoring other keys", () => {
    const logbook = recorded(
      {
        "repo-a": [folder("ABC-0001-one"), folder("ABC-0005-five"), folder("XYZ-0002-other")],
        "repo-b": [folder("XYZ-0003-three")],
      },
      { "repo-a": openRecord("ABC"), "repo-b": openRecord("XYZ") },
    );
    assert.equal(nextChangeId(logbook, "ABC"), "ABC-0006");
    assert.equal(nextChangeId(logbook, "ABC", "repo-a"), "ABC-0006");
    assert.equal(nextChangeId(logbook, "XYZ"), "XYZ-0004");
  });

  test("starts at 1 or at an open range's first number, and after a closed range's last number", () => {
    assert.equal(nextChangeId(recorded({ demo: [] }, { demo: openRecord("ABC") }), "ABC", "demo"), "ABC-0001");
    assert.equal(nextChangeId(recorded({ demo: [] }, { demo: openRecord("ABC", 3) }), "ABC", "demo"), "ABC-0003");
    const closed = recorded(
      { old: [], demo: [] },
      {
        old: {
          key: "NEW",
          ranges: [
            { key: "ABC", first: 1, last: 8 },
            { key: "NEW", first: 1 },
          ],
        },
        demo: openRecord("ABC", 9),
      },
    );
    assert.equal(nextChangeId(closed, "ABC", "demo"), "ABC-0009");
  });

  test("refuses a key that no key record holds", () => {
    const logbook = recorded({ demo: [folder("ZZZ-0001-x")] }, {});
    assert.throws(
      () => nextChangeId(logbook, "ZZZ"),
      failure("no key record holds key 'ZZZ'; record it first with: logbook key add ZZZ --repo <repository-id>"),
    );
  });

  test("rejects an invalid key", () => {
    for (const key of ["abc", "NB", "NBRIDG"]) {
      assert.throws(() => nextChangeId(snapshot({}), key), failure(`invalid repository key: ${key} (expected <KEY>)`));
    }
  });
});

describe("current and former change IDs", () => {
  const changed = (): Snapshot =>
    recorded(
      { demo: [folder("ABC-0001-one"), folder("ABC-0002-two"), folder("XYZ-0003-three")] },
      {
        demo: {
          key: "XYZ",
          ranges: [
            { key: "ABC", first: 1, last: 2 },
            { key: "XYZ", first: 1 },
          ],
        },
      },
    );

  test("derive the current ID from the current key and the former IDs from the other ranges, oldest first", () => {
    const demo = changed().repositories[0];
    assert.equal(currentIdOf(demo, "ABC", 1), "XYZ-0001");
    assert.deepEqual(formerIdsOf(demo, "ABC", 1), ["ABC-0001"]);
    assert.deepEqual(changeIdsOf(demo, demo.changes[2]), { current: "XYZ-0003", former: [] });
    const twice = {
      ...demo,
      keyRecord: {
        key: "DEF",
        ranges: [
          { key: "ABC", first: 1, last: 2 },
          { key: "XYZ", first: 1, last: 3 },
          { key: "DEF", first: 1 },
        ],
      },
    };
    assert.deepEqual(changeIdsOf(twice, demo.changes[0]), { current: "DEF-0001", former: ["ABC-0001", "XYZ-0001"] });
  });

  test("keep the folder ID with no former IDs without a key change or a key record", () => {
    const plain = recorded({ demo: [folder("ABC-0001-one")] }, { demo: openRecord("ABC") }).repositories[0];
    assert.deepEqual(changeIdsOf(plain, plain.changes[0]), { current: "ABC-0001", former: [] });
    const legacy = recorded({ demo: [folder("ABC-0001-one")] }, {}).repositories[0];
    assert.deepEqual(changeIdsOf(legacy, legacy.changes[0]), { current: "ABC-0001", former: [] });
  });

  test("resolve a current and a former ID to the same change", () => {
    const logbook = changed();
    assert.equal(resolveChangeId(logbook, "ABC-0001").change.name, "ABC-0001-one");
    assert.equal(resolveChangeId(logbook, "XYZ-0001").change.name, "ABC-0001-one");
    const record = findChange(logbook, "ABC-0002");
    assert.equal(record.id, "XYZ-0002");
    assert.equal(record.key, "XYZ");
    assert.deepEqual(record.former_ids, ["ABC-0002"]);
    assert.equal(record.number, "0002");
    assert.equal(record.path, "demo/ABC-0002-two");
  });

  test("throw change-not-found for an ID outside every range", () => {
    assert.throws(() => resolveChangeId(changed(), "ABC-0003"), failure("change not found: ABC-0003"));
    assert.throws(() => resolveChangeId(changed(), "ABC-0009"), failure("change not found: ABC-0009"));
  });

  test("count the numbers of frozen folders for the current key", () => {
    assert.equal(nextChangeId(changed(), "XYZ", "demo"), "XYZ-0004");
    const logbook = recorded(
      { demo: [folder("ABC-0001-one"), folder("ABC-0002-two")] },
      {
        demo: {
          key: "XYZ",
          ranges: [
            { key: "ABC", first: 1, last: 2 },
            { key: "XYZ", first: 1 },
          ],
        },
      },
    );
    assert.equal(nextChangeId(logbook, "XYZ", "demo"), "XYZ-0003");
  });
});

describe("key changes", () => {
  const demo = (): Snapshot =>
    recorded({ demo: [folder("ABC-0001-one"), folder("ABC-0002-two")] }, { demo: openRecord("ABC") });

  test("close the old range at the highest number used and open the new key at the same first number", () => {
    assert.deepEqual(changeKey(demo(), "demo", "XYZ"), {
      key: "XYZ",
      ranges: [
        { key: "ABC", first: 1, last: 2 },
        { key: "XYZ", first: 1 },
      ],
    });
  });

  test("drop an open range with no change in it, which releases its key", () => {
    assert.deepEqual(changeKey(recorded({ demo: [] }, { demo: openRecord("ABC") }), "demo", "ABD"), {
      key: "ABD",
      ranges: [{ key: "ABD", first: 1 }],
    });
    const reused = recorded(
      { other: [] },
      {
        other: {
          key: "DEF",
          ranges: [
            { key: "ABC", first: 3, last: 3 },
            { key: "DEF", first: 3 },
          ],
        },
      },
    );
    assert.deepEqual(changeKey(reused, "other", "GHI").ranges, [
      { key: "ABC", first: 3, last: 3 },
      { key: "GHI", first: 3 },
    ]);
  });

  test("take the repository's own former key back without reuse, merging its range", () => {
    const logbook = recorded(
      { demo: [folder("ABC-0001-one"), folder("ABC-0002-two"), folder("XYZ-0003-three")] },
      {
        demo: {
          key: "XYZ",
          ranges: [
            { key: "ABC", first: 1, last: 2 },
            { key: "XYZ", first: 1 },
          ],
        },
      },
    );
    assert.deepEqual(changeKey(logbook, "demo", "ABC"), {
      key: "ABC",
      ranges: [
        { key: "XYZ", first: 1, last: 3 },
        { key: "ABC", first: 1 },
      ],
    });
  });

  test("refuse an invalid key, the current key, and a repository without a key record", () => {
    assert.throws(
      () => changeKey(demo(), "demo", "ab"),
      failure("invalid repository key: ab (expected <KEY>)", "refused"),
    );
    assert.throws(
      () => changeKey(demo(), "demo", "ABC"),
      failure("repository 'demo' already uses key 'ABC'", "refused"),
    );
    assert.throws(
      () => changeKey(demo(), "missing", "XYZ"),
      failure(
        "repository 'missing' has no key record; record its key first with: logbook key add XYZ --repo missing",
        "refused",
      ),
    );
  });

  test("refuse another repository's current key and its former key without reuse, naming the holder", () => {
    const logbook = recorded(
      { demo: [folder("ABC-0001-one")], other: [], old: [] },
      {
        demo: openRecord("ABC"),
        other: openRecord("OTH"),
        old: {
          key: "NEW",
          ranges: [
            { key: "FRM", first: 1, last: 4 },
            { key: "NEW", first: 1 },
          ],
        },
      },
    );
    assert.throws(
      () => changeKey(logbook, "demo", "OTH"),
      failure("repository key 'OTH' is already held by private:other", "refused"),
    );
    assert.throws(
      () => changeKey(logbook, "demo", "FRM"),
      failure("repository key 'FRM' is a former key of private:old; take it again with --reuse", "refused"),
    );
  });

  test("refuse numbers that would overlap another repository's range of the new key, also with reuse", () => {
    const logbook = recorded(
      { demo: [folder("ABC-0001-one")], old: [] },
      {
        demo: openRecord("ABC"),
        old: {
          key: "NEW",
          ranges: [
            { key: "FRM", first: 1, last: 4 },
            { key: "NEW", first: 1 },
          ],
        },
      },
    );
    assert.throws(
      () => changeKey(logbook, "demo", "FRM", { reuse: true }),
      failure(
        "the change numbers of repository 'demo' from 1 would overlap key ranges of 'FRM' held by private:old",
        "refused",
      ),
    );
    const later = recorded(
      { demo: [], old: [] },
      {
        demo: openRecord("ABC", 5),
        old: {
          key: "NEW",
          ranges: [
            { key: "FRM", first: 1, last: 4 },
            { key: "NEW", first: 1 },
          ],
        },
      },
    );
    assert.deepEqual(changeKey(later, "demo", "FRM", { reuse: true }), {
      key: "FRM",
      ranges: [{ key: "FRM", first: 5 }],
    });
  });
});

describe("check after a key change", () => {
  const renamed: KeyRecord = {
    key: "XYZ",
    ranges: [
      { key: "ABC", first: 1, last: 2 },
      { key: "XYZ", first: 1 },
    ],
  };

  test("accepts frozen folders and prerequisites that name current or former IDs", () => {
    const logbook = recorded(
      {
        demo: [
          folder("ABC-0001-one"),
          folder("ABC-0002-two", { spec: "status: draft\nprerequisites: XYZ-0001", plan: "status: draft" }),
          folder("XYZ-0003-three", { spec: "status: draft\nprerequisites: ABC-0002", plan: "status: draft" }),
        ],
      },
      { demo: renamed },
    );
    assert.deepEqual(checkLogbook(logbook), { errors: [], warnings: [] });
  });

  test("reports a folder outside every range", () => {
    const logbook = recorded({ demo: [folder("ABC-0001-one"), folder("ABC-0009-late")] }, { demo: renamed });
    assert.deepEqual(checkLogbook(logbook).errors, [
      "volume 'private': change folder demo/ABC-0009-late is outside the key ranges of repository 'demo'",
    ]);
  });

  test("reports an ID that two ranges resolve to two changes", () => {
    const logbook = recorded(
      { demo: [folder("ABC-0001-one")], other: [folder("XYZ-0001-other")] },
      {
        demo: renamed,
        other: {
          key: "OTH",
          ranges: [
            { key: "XYZ", first: 1, last: 1 },
            { key: "OTH", first: 2 },
          ],
        },
      },
    );
    assert.deepEqual(checkLogbook(logbook).errors, [
      "volume private: key 'XYZ' has overlapping key ranges in more than one repository: private:demo, private:other",
      "volume private: change ID 'XYZ-0001' resolves to more than one change through key ranges: private:demo/ABC-0001-one, private:other/XYZ-0001-other",
    ]);
  });

  test("reports a cycle that exists only through former IDs", () => {
    const logbook = recorded(
      {
        demo: [
          folder("ABC-0001-one", { spec: "status: draft\nprerequisites: ABC-0002", plan: "status: draft" }),
          folder("ABC-0002-two", { spec: "status: draft\nprerequisites: XYZ-0001", plan: "status: draft" }),
        ],
      },
      { demo: renamed },
    );
    assert.deepEqual(checkLogbook(logbook).errors, [
      "volume private: prerequisites form a cycle: XYZ-0001 -> XYZ-0002 -> XYZ-0001",
    ]);
  });

  test("reports a prerequisite that is the change itself, or the same change twice, through a former ID", () => {
    const logbook = recorded(
      {
        demo: [
          folder("ABC-0001-one"),
          folder("ABC-0002-two", {
            spec: "status: draft\nprerequisites: XYZ-0002, ABC-0001, XYZ-0001",
            plan: "status: draft",
          }),
        ],
      },
      { demo: renamed },
    );
    assert.deepEqual(checkLogbook(logbook).errors, [
      "volume 'private': demo/ABC-0002-two/spec.md: prerequisite 'XYZ-0002' is the change itself",
      "volume 'private': demo/ABC-0002-two/spec.md: prerequisites 'ABC-0001' and 'XYZ-0001' name the same change",
    ]);
  });
});

describe("cross-volume references", () => {
  const APPROVED = "status: approved\napproved: 2026-01-02";
  const DONE = "status: done\napproved: 2026-01-02";
  const ABANDONED = "status: abandoned\nreason: dropped";

  function change(name: string, spec: string, bodies: Partial<Record<DocumentKind, string>> = {}): ChangeFolder {
    const plan = spec.startsWith("status: draft") ? "status: draft" : APPROVED;
    const frontmatter: Record<DocumentKind, string> = { spec, plan, tasks: APPROVED };
    const kinds: DocumentKind[] = spec.startsWith("status: done") ? ["plan", "spec", "tasks"] : ["plan", "spec"];
    const read = (kind: DocumentKind): DocumentRead =>
      kinds.includes(kind)
        ? { type: "text", text: `---\n${frontmatter[kind]}\n---\n\n${bodies[kind] ?? `# ${kind}\n`}` }
        : { type: "missing" };
    return {
      name,
      entries: kinds.map((kind) => ({ name: `${kind}.md`, isFile: true })),
      documents: { spec: read("spec"), plan: read("plan"), tasks: read("tasks") },
    };
  }

  /** Volume `a` holds repository `ra` (`AAA`), volume `b` holds `rb` (`BBB`, formerly `OLD` for 1 to 2). */
  function volumes(a: ChangeFolder[], b: ChangeFolder[] = [change("OLD-0001-one", "status: draft")]): Snapshot {
    return {
      root: "/logbook",
      rootExists: true,
      rootFolders: [],
      volumes: [
        { name: "a", exists: true, isGitRepository: true },
        { name: "b", exists: true, isGitRepository: true },
      ],
      repositories: [
        { volume: "a", name: "ra", changes: a, keyRecord: { key: "AAA", ranges: [{ key: "AAA", first: 1 }] } },
        {
          volume: "b",
          name: "rb",
          changes: b,
          keyRecord: {
            key: "BBB",
            ranges: [
              { key: "OLD", first: 1, last: 2 },
              { key: "BBB", first: 1 },
            ],
          },
        },
      ],
    };
  }

  const SPEC = "volume 'a': ra/AAA-0001-x/spec.md";
  const tail = "in volume 'b'; a change may name only changes in its own volume";

  test("reports a body or prerequisites of an open change that name a change in another volume", () => {
    const logbook = volumes([
      change("AAA-0001-x", "status: draft\nprerequisites: BBB-0001", {
        spec: "# Follow BBB-0001\n\nAgain BBB-0001.\n",
        tasks: "# Tasks\n\n```sh\nlogbook show BBB-0001\n```\n",
      }),
    ]);
    assert.deepEqual(checkLogbook(logbook).errors, [
      `${SPEC}: body names change 'BBB-0001' ${tail}`,
      `${SPEC}: field prerequisites names change 'BBB-0001' ${tail}`,
    ]);
    assert.deepEqual(
      crossVolumeReferences(logbook).map((reference) => reference.key),
      ["a:ra/AAA-0001-x|spec|b:rb/OLD-0001-one", "a:ra/AAA-0001-x|prerequisites|b:rb/OLD-0001-one"],
    );
  });

  test("names a former ID as written next to the current ID", () => {
    const logbook = volumes([
      change("AAA-0001-x", APPROVED, { plan: "# Plan\n\nOLD-0001 and BBB-0001.\n" }),
      change("AAA-0002-y", "status: draft\nprerequisites: OLD-0001"),
    ]);
    assert.deepEqual(checkLogbook(logbook).errors, [
      `volume 'a': ra/AAA-0001-x/plan.md: body names change 'BBB-0001' (written 'OLD-0001', 'BBB-0001') ${tail}`,
      `volume 'a': ra/AAA-0002-y/spec.md: field prerequisites names change 'BBB-0001' (written 'OLD-0001') ${tail}`,
    ]);
  });

  test("reports no same-volume or unknown ID, and nothing for done or abandoned changes", () => {
    const body = { spec: "# Spec\n\nBBB-0001\n", plan: "# Plan\n\nOLD-0001\n" };
    const logbook = volumes([
      change("AAA-0001-x", "status: draft", { spec: "# Spec\n\nAAA-0002 and ZZZ-0009.\n" }),
      change("AAA-0002-y", "status: draft\nprerequisites: AAA-0001"),
      change("AAA-0003-done", `${DONE}\nprerequisites: BBB-0001`, body),
      change("AAA-0004-gone", `${ABANDONED}\nprerequisites: BBB-0001`, body),
    ]);
    assert.deepEqual(checkLogbook(logbook), { errors: [], warnings: [] });
  });
});

describe("prerequisite rewrite", () => {
  const mapping = new Map([
    ["ABC-0001", "XYZ-0001"],
    ["ABC-0002", "XYZ-0002"],
  ]);
  const texts = (spec: string): ChangeTexts => ({ spec: `---\n${spec}\n---\n\n# Spec\n`, plan: null, tasks: null });

  test("changes only the prerequisites field, on any status, and keeps approvals and workflow fields", () => {
    const done =
      "status: done\napproved: 2026-11-01\nprerequisites: ABC-0001, OTH-0004, ABC-0002\nqueued: yes\ntarget-machine: laptop-1";
    assert.deepEqual(rewritePrerequisites("DEP-0001", texts(done), mapping), {
      spec: "---\nstatus: done\napproved: 2026-11-01\nprerequisites: XYZ-0001, OTH-0004, XYZ-0002\nqueued: yes\ntarget-machine: laptop-1\n---\n\n# Spec\n",
    });
    const abandoned = "status: abandoned\nreason: Gone.\nprerequisites: ABC-0002";
    assert.match(
      rewritePrerequisites("DEP-0002", texts(abandoned), mapping).spec!,
      /^---\nstatus: abandoned\nreason: Gone\.\nprerequisites: XYZ-0002\n---/,
    );
  });

  test("returns no text without prerequisites or without a renamed entry", () => {
    assert.deepEqual(rewritePrerequisites("DEP-0001", texts("status: draft"), mapping), {});
    assert.deepEqual(rewritePrerequisites("DEP-0001", texts("status: draft\nprerequisites: OTH-0001"), mapping), {});
  });
});

describe("recorded keys", () => {
  test("requireRecordedKey returns the record of a repository with this current key", () => {
    const logbook = recorded({ demo: [] }, { demo: openRecord("ABC") });
    assert.deepEqual(requireRecordedKey(logbook, "ABC", "demo"), openRecord("ABC"));
  });

  test("requireRecordedKey refuses a missing record naming key add, a malformed one, and another key", () => {
    const logbook = recorded({ demo: [], plain: [], broken: [] }, { demo: openRecord("ABC") });
    logbook.repositories.find((repository) => repository.name === "broken")!.keyRecordError = "unknown field 'name'";
    assert.throws(
      () => requireRecordedKey(logbook, "PLN", "plain"),
      failure("repository 'plain' has no key record; record its key first with: logbook key add <KEY> --repo plain"),
    );
    assert.throws(() => requireRecordedKey(logbook, "ABC", "missing"), {
      message: /has no key record.*logbook key add/,
    });
    assert.throws(
      () => requireRecordedKey(logbook, "BRK", "broken"),
      failure("the key record of private:broken is malformed: unknown field 'name'"),
    );
    assert.throws(
      () => requireRecordedKey(logbook, "ABD", "demo"),
      failure("repository 'demo' uses key 'ABC', not 'ABD'"),
    );
  });

  test("keyHolders finds a key held by a record or used by folders in any volume, and a former key", () => {
    const logbook = recorded(
      { demo: [], old: [] },
      {
        demo: openRecord("ABC"),
        old: {
          key: "NEW",
          ranges: [
            { key: "FRM", first: 1, last: 2 },
            { key: "NEW", first: 1 },
          ],
        },
      },
      "work",
    );
    logbook.repositories.push({ volume: "private", name: "legacy", changes: [folder("OLD-0002-x")] });
    assert.deepEqual(keyHolders(logbook, "ABC", "other"), { current: ["work:demo"], former: [] });
    assert.deepEqual(keyHolders(logbook, "OLD", "other"), { current: ["private:legacy"], former: [] });
    assert.deepEqual(keyHolders(logbook, "FRM", "other"), { current: [], former: ["work:old"] });
    assert.deepEqual(keyHolders(logbook, "ABC", "demo"), { current: [], former: [] });
    assert.deepEqual(keyHolders(logbook, "ZZZ", "other"), { current: [], former: [] });
  });
});

describe("documents", () => {
  const SPEC = "---\nstatus: approved\napproved: 2026-11-01\nticket: ABC-1\n---\n\n# Specification: X\n\nBody.\n";

  test("splits a document into frontmatter fields and body", () => {
    const parts = splitDocument(LABEL, SPEC);
    assert.deepEqual({ ...documentFields(parts) }, { status: "approved", approved: "2026-11-01", ticket: "ABC-1" });
    assert.equal(parts.body, "# Specification: X\n\nBody.\n");
  });

  test("sets, adds, and removes fields in order", () => {
    let parts = splitDocument(LABEL, SPEC);
    parts = setField(parts, "status", "done");
    parts = setField(parts, "reason", "dropped");
    parts = removeField(parts, "approved");
    assert.equal(
      joinDocument(parts),
      "---\nstatus: done\nticket: ABC-1\nreason: dropped\n---\n\n# Specification: X\n\nBody.\n",
    );
  });

  test("joins an unchanged document byte for byte, also with CRLF line endings", () => {
    for (const text of [SPEC, SPEC.replaceAll("\n", "\r\n"), "---\nstatus: draft\n---\n", "---\nstatus: draft\n---"]) {
      assert.equal(joinDocument(splitDocument(LABEL, text)), text);
    }
  });

  test("keeps CRLF line endings for new fields", () => {
    const parts = setField(splitDocument(LABEL, "---\r\nstatus: draft\r\n---\r\n"), "approved", "2026-11-01");
    assert.equal(joinDocument(parts), "---\r\nstatus: draft\r\napproved: 2026-11-01\r\n---\r\n");
  });

  test("replaces the body after one blank line", () => {
    const parts = setBody(splitDocument(LABEL, "---\nstatus: draft\n---\n# Old\n"), "# New\n");
    assert.equal(joinDocument(parts), "---\nstatus: draft\n---\n\n# New\n");
  });

  test("rejects a document without frontmatter and a value that is not one line", () => {
    assert.throws(
      () => splitDocument(LABEL, "# No frontmatter\n"),
      failure(`${LABEL}: missing frontmatter opening '---'`),
    );
    assert.throws(() => setField(splitDocument(LABEL, SPEC), "reason", "two\nlines"), CommandError);
  });
});

describe("edits", () => {
  const ID = "ABC-0001";
  const doc = (frontmatter: string, body = "# Title\n") => `---\n${frontmatter}\n---\n\n${body}`;
  const DATE = "2026-11-13";
  const approved = (date = "2026-11-01") => `status: approved\napproved: ${date}`;
  const texts = (spec: string | null, plan: string | null, tasks: string | null = null): ChangeTexts => ({
    spec: spec === null ? null : doc(spec),
    plan: plan === null ? null : doc(plan),
    tasks: tasks === null ? null : doc(tasks),
  });

  test("newChange fills both titles as drafts", () => {
    const templates = {
      spec: doc("status: draft", "# Specification: <title>\n\n## Problem\n"),
      plan: doc("status: draft", "# Plan: <title>\n"),
    };
    assert.deepEqual(newChange(templates, "Example"), {
      spec: doc("status: draft", "# Specification: Example\n\n## Problem\n"),
      plan: doc("status: draft", "# Plan: Example\n"),
    });
    assert.throws(() => newChange(templates, undefined), failure("title must be one non-empty line"));
    assert.throws(() => newChange(templates, "  "), failure("title must be one non-empty line"));
  });

  test("newChange adds a valid ticket only to the specification", () => {
    const templates = {
      spec: doc("status: draft", "# Specification: <title>\n"),
      plan: doc("status: draft", "# Plan: <title>\n"),
    };
    assert.deepEqual(newChange(templates, "Example", "ABC-12"), {
      spec: doc("status: draft\nticket: ABC-12", "# Specification: Example\n"),
      plan: doc("status: draft", "# Plan: Example\n"),
    });
    assert.throws(() => newChange(templates, "Example", "abc-12"), failure("ticket must look like ABC-123"));
  });

  test("writeBody replaces the body and keeps the frontmatter of a draft", () => {
    const current = texts("status: draft\nticket: ABC-1", "status: draft");
    assert.deepEqual(writeBody(ID, current, "spec", "# New\n"), {
      spec: doc("status: draft\nticket: ABC-1", "# New\n"),
    });
  });

  test("writeBody rejects an empty body and one that starts with ---", () => {
    const current = texts("status: draft", "status: draft");
    assert.throws(() => writeBody(ID, current, "spec", " \n"), failure("the document body is empty"));
    assert.throws(() => writeBody(ID, current, "spec", "---\nstatus: x\n---\n"), CommandError);
  });

  test("writeBody on an approved document sets every approval back to draft", () => {
    const current = texts(
      `${approved()}\nremote: https://example.com/a.git\nbranch: main`,
      approved(),
      approved("2026-11-02"),
    );
    assert.deepEqual(writeBody(ID, current, "plan", "# New plan\n"), {
      spec: doc("status: draft\nremote: https://example.com/a.git\nbranch: main"),
      plan: doc("status: draft", "# New plan\n"),
      tasks: doc("status: draft"),
    });
  });

  test("writeBody with --fix keeps every status and date", () => {
    const current = texts(approved(), approved(), approved("2026-11-02"));
    assert.deepEqual(writeBody(ID, current, "plan", "# Fixed\n", "typo"), { plan: doc(approved(), "# Fixed\n") });
    assert.throws(() => writeBody(ID, current, "plan", "# Fixed\n", ""), failure("--fix must be one non-empty line"));
  });

  test("writeBody without --fix refuses a done or abandoned change", () => {
    const done = texts("status: done\napproved: 2026-11-01", approved(), approved("2026-11-02"));
    assert.throws(
      () => writeBody(ID, done, "spec", "# New\n"),
      failure(`cannot write to ${ID}: it is done`, "refused"),
    );
    assert.throws(
      () => writeBody(ID, done, "plan", "# New\n"),
      failure(`cannot write to ${ID}: it is done`, "refused"),
    );
    const abandoned = texts("status: abandoned\nreason: x", "status: draft");
    assert.throws(
      () => writeBody(ID, abandoned, "spec", "# New\n"),
      failure(`cannot write to ${ID}: it is abandoned`, "refused"),
    );
  });

  test("writeBody with --fix on a done change keeps every status, date, and field", () => {
    const spec =
      "status: done\napproved: 2026-11-01\nremote: https://example.com/a.git\nbranch: main\nharness-type: claude";
    const done = texts(spec, approved(), approved("2026-11-02"));
    assert.deepEqual(writeBody(ID, done, "spec", "# Fixed\n", "typo"), { spec: doc(spec, "# Fixed\n") });
    assert.deepEqual(writeBody(ID, done, "tasks", "# Fixed\n", "typo"), {
      tasks: doc(approved("2026-11-02"), "# Fixed\n"),
    });
  });

  test("writeBody creates a task list only after the spec and plan are approved", () => {
    assert.deepEqual(writeBody(ID, texts(approved(), approved()), "tasks", "# Tasks\n"), {
      tasks: doc("status: draft", "# Tasks\n"),
    });
    assert.throws(
      () => writeBody(ID, texts("status: draft", "status: draft"), "tasks", "# Tasks\n"),
      failure(`a task list needs an approved spec and plan in ${ID}`),
    );
  });

  test("writeBody reports identical text as no change", () => {
    const current = texts(approved(), approved());
    assert.deepEqual(writeBody(ID, current, "spec", "# Title\n"), { spec: current.spec });
  });

  test("approve accepts spec and plan together or tasks alone, with the date", () => {
    assert.deepEqual(approve(ID, texts("status: draft", "status: draft"), ["spec", "plan"], DATE), {
      spec: doc(approved(DATE)),
      plan: doc(approved(DATE)),
    });
    assert.deepEqual(approve(ID, texts(approved(), approved(), "status: draft"), ["tasks"], DATE), {
      tasks: doc(approved(DATE)),
    });
    const invalid = failure("approve takes 'spec plan' together or 'tasks' alone");
    for (const kinds of [["spec"], ["plan"], ["spec", "tasks"], ["spec", "plan", "tasks"], []]) {
      assert.throws(() => approve(ID, texts("status: draft", "status: draft", "status: draft"), kinds, DATE), invalid);
    }
    assert.throws(() => approve(ID, texts("status: draft", "status: draft", "status: draft"), ["tasks"], DATE), {
      code: "approval-order",
      details: { change_id: ID, documents: ["spec", "plan"] },
    });
    assert.throws(() => approve(ID, texts(approved(), approved()), ["spec", "plan"], DATE), CommandError);
    assert.throws(() => approve(ID, texts(approved(), approved()), ["tasks"], DATE), failure(`${ID} has no tasks`));
  });

  test("markDone keeps the approval date and needs every document approved", () => {
    assert.deepEqual(markDone(ID, texts(approved(), approved(), approved())), {
      spec: doc("status: done\napproved: 2026-11-01"),
    });
    assert.throws(
      () => markDone(ID, texts(approved(), approved(), "status: draft")),
      failure(`cannot mark ${ID} done: tasks must be approved`),
    );
  });

  test("abandon removes the approval and adds a one-line reason", () => {
    assert.deepEqual(abandon(ID, texts(approved(), approved()), "Not needed"), {
      spec: doc("status: abandoned\nreason: Not needed"),
    });
    assert.throws(
      () => abandon(ID, texts(approved(), approved()), undefined),
      failure("--reason must be one non-empty line"),
    );
    assert.throws(() => abandon(ID, texts(approved(), approved()), "two\nlines"), CommandError);
  });

  test("abandon refuses a done or abandoned change", () => {
    assert.throws(
      () => abandon(ID, texts("status: done\napproved: 2026-11-01", approved()), "Not needed"),
      failure(`cannot abandon ${ID}: it is done`, "refused"),
    );
    assert.throws(
      () => abandon(ID, texts("status: abandoned\nreason: x", "status: draft"), "Not needed"),
      failure(`cannot abandon ${ID}: it is abandoned`, "refused"),
    );
  });

  test("abandon removes the queue, target machine, and claim and keeps the remote and branch", () => {
    const current = texts(
      `${approved()}\nremote: https://example.com/a.git\nbranch: feat/x\nqueued: yes\ntarget-machine: laptop-1\nclaimed-by: laptop-2`,
      approved(),
      approved("2026-11-02"),
    );
    assert.deepEqual(abandon(ID, current, "Not needed"), {
      spec: doc("status: abandoned\nremote: https://example.com/a.git\nbranch: feat/x\nreason: Not needed"),
    });
  });

  test("recordFields sets only implementation fields and keeps status and approval", () => {
    const current = texts(approved(), approved());
    const branch = recordFields(ID, current, { remote: "https://example.com/a.git", branch: "feat/x" });
    assert.deepEqual(branch, {
      texts: { spec: doc(`${approved()}\nremote: https://example.com/a.git\nbranch: feat/x`) },
      what: "branch",
    });
    const withBranch = { ...current, spec: branch.texts.spec! };
    const mergeRequest = recordFields(ID, withBranch, {
      remote: "https://example.com/a.git",
      "merge-request": "https://example.com/mr/1",
      "merge-request-status": "open",
    });
    assert.equal(mergeRequest.what, "merge request");
    assert.equal(
      mergeRequest.texts.spec,
      doc(
        `${approved()}\nremote: https://example.com/a.git\nbranch: feat/x\nmerge-request: https://example.com/mr/1\nmerge-request-status: open`,
      ),
    );
    assert.deepEqual(recordFields(ID, withBranch, { branch: "feat/x" }).texts, { spec: withBranch.spec });
    assert.throws(() => recordFields(ID, current, {}), CommandError);
  });

  test("recordFields sets, replaces, and removes the ticket and keeps status and approval", () => {
    const current = texts(approved(), approved(), approved("2026-11-02"));
    const set = recordFields(ID, current, { ticket: "ABC-12" });
    assert.deepEqual(set.texts, { spec: doc(`${approved()}\nticket: ABC-12`) });
    const withTicket = { ...current, spec: set.texts.spec! };
    assert.deepEqual(recordFields(ID, withTicket, { ticket: "ABC-34" }).texts, {
      spec: doc(`${approved()}\nticket: ABC-34`),
    });
    assert.deepEqual(recordFields(ID, withTicket, { ticket: "none" }).texts, { spec: doc(approved()) });
    assert.deepEqual(recordFields(ID, current, { ticket: "none" }).texts, { spec: current.spec });
  });

  test("recordFields names a ticket change alone with the ticket kind, and with other fields beside their kind", () => {
    const current = texts(`${approved()}\nticket: ABC-12`, approved());
    assert.equal(recordFields(ID, current, { ticket: "ABC-34" }).what, "ticket");
    assert.equal(recordFields(ID, current, { ticket: "ABC-34" }).ticket, "ABC-34");
    assert.equal(recordFields(ID, current, { ticket: "none" }).ticket, null);
    assert.equal(recordFields(ID, current, { ticket: "ABC-34", branch: "feat/x" }).what, "branch");
    assert.equal(recordFields(ID, current, { ticket: "ABC-12", branch: "feat/x" }).ticket, undefined);
  });

  test("recordFields refuses a malformed ticket, and none is never a ticket", () => {
    const current = texts(approved(), approved());
    for (const ticket of ["abc-1", "ABC", "", "ABC-12 x"]) {
      assert.throws(
        () => recordFields(ID, current, { ticket, branch: "feat/x" }),
        failure("ticket must look like ABC-123", "usage"),
      );
    }
    assert.equal(TICKET.test("none"), false);
  });

  const all = (spec = approved()) => texts(spec, approved(), approved("2026-11-02"));
  const REMOTE = "remote: https://example.com/a.git\nbranch: feat/x";

  test("writeBody without --fix removes queue fields, and with --fix keeps them", () => {
    const queued = all(`${approved()}\nqueued: yes\ntarget-machine: laptop-1`);
    assert.equal(writeBody(ID, queued, "plan", "# New\n").spec, doc("status: draft"));
    assert.deepEqual(writeBody(ID, queued, "plan", "# New\n", "typo"), { plan: doc(approved(), "# New\n") });
  });

  test("setPrerequisites on an approved, queued change sets every document back to draft", () => {
    const result = setPrerequisites(ID, all(`${approved()}\nqueued: yes\ntarget-machine: laptop-1`), [
      "ABC-0002",
      "XYZ-0001",
    ]);
    assert.deepEqual(result, {
      spec: doc("status: draft\nprerequisites: ABC-0002, XYZ-0001"),
      plan: doc("status: draft"),
      tasks: doc("status: draft"),
    });
  });

  test("setPrerequisites replaces or removes the field and changes nothing for the same list", () => {
    const draft = texts("status: draft\nprerequisites: ABC-0002", "status: draft");
    assert.deepEqual(setPrerequisites(ID, draft, ["ABC-0003"]), {
      spec: doc("status: draft\nprerequisites: ABC-0003"),
    });
    assert.deepEqual(setPrerequisites(ID, draft, []), { spec: doc("status: draft") });
    const current = all(`${approved()}\nprerequisites: ABC-0002\nqueued: yes`);
    assert.deepEqual(setPrerequisites(ID, current, ["ABC-0002"]), { spec: current.spec });
  });

  test("setPrerequisites refuses a done or abandoned change", () => {
    assert.throws(
      () => setPrerequisites(ID, all("status: done\napproved: 2026-11-01"), []),
      failure(`cannot set the prerequisites of ${ID}: it is done`),
    );
    assert.throws(() => setPrerequisites(ID, all("status: abandoned\nreason: x"), ["ABC-0002"]), CommandError);
  });

  test("queue sets or removes the target machine and unqueue removes both fields", () => {
    const target = queueChange(ID, all(), "laptop-1");
    assert.deepEqual(target, { spec: doc(`${approved()}\nqueued: yes\ntarget-machine: laptop-1`) });
    assert.deepEqual(queueChange(ID, { ...all(), spec: target.spec! }, "laptop-1"), target);
    const untargeted = queueChange(ID, { ...all(), spec: target.spec! });
    assert.deepEqual(untargeted, { spec: doc(`${approved()}\nqueued: yes`) });
    assert.deepEqual(queueChange(ID, { ...all(), spec: untargeted.spec! }), untargeted);
    assert.deepEqual(unqueueChange(ID, { ...all(), spec: target.spec! }), { spec: doc(approved()) });
  });

  test("changeRecord maps an absent or present target machine", () => {
    const absentSnapshot = snapshot({ repo: [folder("ABC-0001-x")] });
    const absentRepository = absentSnapshot.repositories[0];
    assert.equal(changeRecord(absentSnapshot, absentRepository, absentRepository.changes[0]).target_machine, null);

    const targetSnapshot = snapshot({
      repo: [
        folder("ABC-0001-x", { spec: "status: draft\nqueued: yes\ntarget-machine: laptop-1", plan: "status: draft" }),
      ],
    });
    const targetRepository = targetSnapshot.repositories[0];
    assert.equal(
      changeRecord(targetSnapshot, targetRepository, targetRepository.changes[0]).target_machine,
      "laptop-1",
    );
  });

  test("a claimed change keeps its target and refuses target changes", () => {
    const claimedTarget = all(`${approved()}\nqueued: yes\ntarget-machine: laptop-1\nclaimed-by: laptop-2`);
    assert.deepEqual(queueChange(ID, claimedTarget, "laptop-1"), { spec: claimedTarget.spec });
    assert.throws(
      () => queueChange(ID, claimedTarget, "laptop-3"),
      failure(`cannot change the target machine of ${ID}: it is claimed by laptop-2`),
    );
    assert.throws(
      () => queueChange(ID, claimedTarget),
      failure(`cannot change the target machine of ${ID}: it is claimed by laptop-2`),
    );
    const claimedUntargeted = all(`${approved()}\nqueued: yes\nclaimed-by: laptop-2`);
    assert.deepEqual(queueChange(ID, claimedUntargeted), { spec: claimedUntargeted.spec });
  });

  test("queue refuses an unapproved task list and a done or abandoned change", () => {
    assert.throws(
      () => queueChange(ID, texts(approved(), approved(), "status: draft")),
      failure(`cannot queue ${ID}: tasks must be approved`),
    );
    assert.throws(
      () => queueChange(ID, texts(approved(), approved())),
      failure(`cannot queue ${ID}: tasks must be approved`),
    );
    assert.throws(
      () => queueChange(ID, all("status: done\napproved: 2026-11-01")),
      failure(`cannot queue ${ID}: it is done`),
    );
    assert.throws(
      () => queueChange(ID, all("status: abandoned\nreason: x")),
      failure(`cannot queue ${ID}: it is abandoned`),
    );
  });

  test("unqueue refuses a claimed change", () => {
    assert.throws(
      () => unqueueChange(ID, all(`${approved()}\nqueued: yes\nclaimed-by: laptop-1`)),
      failure(`cannot unqueue ${ID}: it is claimed by laptop-1`),
    );
  });

  test("claim sets the machine, remote, and branch and keeps every status and date", () => {
    const claim = { machine: "laptop-1", remote: "https://example.com/a.git", branch: "feat/x" };
    assert.deepEqual(claimChange(ID, all(), claim), { spec: doc(`${approved()}\nclaimed-by: laptop-1\n${REMOTE}`) });
    assert.deepEqual(claimChange(ID, all(), { machine: "laptop-1" }), {
      spec: doc(`${approved()}\nclaimed-by: laptop-1`),
    });
    assert.deepEqual(claimChange(ID, all(), { machine: "laptop-1", branch: "feat/x" }), {
      spec: doc(`${approved()}\nclaimed-by: laptop-1\nbranch: feat/x`),
    });
  });

  test("claim leaves a target machine unchanged", () => {
    const queuedTarget = all(`${approved()}\nqueued: yes\ntarget-machine: laptop-1`);
    assert.deepEqual(claimChange(ID, queuedTarget, { machine: "laptop-2" }), {
      spec: doc(`${approved()}\nqueued: yes\ntarget-machine: laptop-1\nclaimed-by: laptop-2`),
    });
  });

  test("claim by the same machine with the same remote and branch changes nothing", () => {
    const claimed = all(`${approved()}\nclaimed-by: laptop-1\n${REMOTE}`);
    const claim = { machine: "laptop-1", remote: "https://example.com/a.git", branch: "feat/x" };
    assert.deepEqual(claimChange(ID, claimed, claim), { spec: claimed.spec });
    assert.deepEqual(claimChange(ID, claimed, { machine: "laptop-1" }), { spec: claimed.spec });
  });

  test("claim refuses another machine, another remote or branch, and an unapproved or finished change", () => {
    const claimed = all(`${approved()}\nclaimed-by: laptop-1\n${REMOTE}`);
    assert.throws(
      () => claimChange(ID, claimed, { machine: "desktop" }),
      failure(`cannot claim ${ID}: it is claimed by laptop-1`),
    );
    assert.throws(
      () => claimChange(ID, claimed, { machine: "laptop-1", remote: "https://example.com/a.git", branch: "feat/y" }),
      failure(`cannot claim ${ID}: laptop-1 claimed it with remote https://example.com/a.git and branch feat/x`),
    );
    assert.throws(
      () => claimChange(ID, texts(approved(), approved(), "status: draft"), { machine: "laptop-1" }),
      failure(`cannot claim ${ID}: tasks must be approved`),
    );
    assert.throws(
      () => claimChange(ID, all("status: done\napproved: 2026-11-01"), { machine: "laptop-1" }),
      failure(`cannot claim ${ID}: it is done`),
    );
    assert.throws(() => claimChange(ID, all(), { machine: " " }), failure("--machine must be one non-empty line"));
  });

  test("release removes only the claim and refuses an unclaimed change", () => {
    const claimed = all(`${approved()}\nqueued: yes\ntarget-machine: laptop-1\nclaimed-by: laptop-2\n${REMOTE}`);
    assert.deepEqual(releaseChange(ID, claimed), {
      spec: doc(`${approved()}\nqueued: yes\ntarget-machine: laptop-1\n${REMOTE}`),
    });
    assert.throws(() => releaseChange(ID, all()), failure(`cannot release ${ID}: it is not claimed`));
  });

  test("commit messages", () => {
    assert.equal(newChangeMessage(ID), "📝 docs(logbook): draft ABC-0001 spec and plan");
    assert.equal(draftMessage(ID, "tasks"), "📝 docs(logbook): draft ABC-0001 tasks");
    assert.equal(fixMessage(ID, "plan", "typo"), "✏️ fix(logbook): typo in ABC-0001 plan");
    assert.equal(approveMessage(ID, "spec plan"), "📝 docs(logbook): approve ABC-0001 spec and plan");
    assert.equal(approveMessage(ID, "tasks"), "📝 docs(logbook): approve ABC-0001 tasks");
    assert.equal(doneMessage(ID), "✅ chore(logbook): mark ABC-0001 done");
    assert.equal(abandonMessage(ID), "🚫 chore(logbook): abandon ABC-0001");
    assert.equal(recordMessage(ID, "branch"), "🔗 chore(logbook): record ABC-0001 branch");
    assert.equal(recordMessage(ID, "merge request"), "🔗 chore(logbook): record ABC-0001 merge request");
    assert.equal(recordMessage(ID, "ticket", "ABC-12"), "🔗 chore(logbook): record ticket ABC-12 for ABC-0001");
    assert.equal(recordMessage(ID, "ticket", null), "🔗 chore(logbook): remove ticket from ABC-0001");
    assert.equal(recordMessage(ID, "branch", "ABC-12"), "🔗 chore(logbook): record ABC-0001 branch and ticket ABC-12");
    assert.equal(recordMessage(ID, "branch", null), "🔗 chore(logbook): record ABC-0001 branch and remove ticket");
    assert.equal(prerequisitesMessage(ID), "📝 docs(logbook): set ABC-0001 prerequisites");
    assert.equal(queueMessage(ID), "🔧 chore(logbook): queue ABC-0001");
    assert.equal(queueMessage(ID, "laptop-1"), "🔧 chore(logbook): queue ABC-0001 for laptop-1");
    assert.equal(unqueueMessage(ID), "🔧 chore(logbook): unqueue ABC-0001");
    assert.equal(claimMessage(ID, "laptop-1"), "🔧 chore(logbook): claim ABC-0001 on laptop-1");
    assert.equal(releaseMessage(ID), "🔧 chore(logbook): release ABC-0001 claim");
  });
});
