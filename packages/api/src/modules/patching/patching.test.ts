import { describe, expect, it } from "vite-plus/test";

import {
  applyUnifiedDiffToFiles,
  assertNonDefaultTargetBranch,
  buildPatchBranchName,
  createInMemoryArtifactsWorkspace,
  createInMemoryGitHubPrPort,
  createInMemoryGitPatchRuntime,
  executeApprovedPatch,
  executeApprovedPatchInputSchema,
  ForbiddenTargetBranchError,
  MAX_UNPACKED_TREE_BYTES,
  normalizeArtifactsGitToken,
  PatchApplyError,
  patchExecutionResultSchema,
} from "./index";

const SYNTHETIC_HANDLER_FILE = [
  'import { parsePayload } from "./parser";',
  "",
  "export function handleRequest(raw: string | null): string {",
  "  const parsed = parsePayload(raw);",
  "  return parsed.message;",
  "}",
  "",
  "export function formatStatus(code: number): string {",
  "  return `status:${code}`;",
  "}",
  "",
].join("\n");

const SYNTHETIC_MULTI_HUNK_DIFF = [
  "diff --git a/src/handler.ts b/src/handler.ts",
  "index 1111111..2222222 100644",
  "--- a/src/handler.ts",
  "+++ b/src/handler.ts",
  "@@ -2,5 +2,8 @@",
  " ",
  " export function handleRequest(raw: string | null): string {",
  "+  if (raw === null) {",
  '+    return "empty";',
  "+  }",
  "   const parsed = parsePayload(raw);",
  "   return parsed.message;",
  " }",
  "@@ -8,3 +11,3 @@",
  " export function formatStatus(code: number): string {",
  "-  return `status:${code}`;",
  "+  return `http-status:${code}`;",
  " }",
  "",
].join("\n");

describe("patching schemas", () => {
  it("validates strict ExecuteApprovedPatchInput and rejects unknown properties", () => {
    const valid = executeApprovedPatchInputSchema.parse({
      incidentId: "inc_test_001",
      owner: "acme-org",
      repo: "worker-api",
      baseBranch: "main",
      unifiedDiff: SYNTHETIC_MULTI_HUNK_DIFF,
      diagnosisSummary: "Guard null payload before calling parsePayload.",
    });

    expect(valid.defaultBranch).toBe("main");
    expect(valid.maxTreeBytes).toBe(MAX_UNPACKED_TREE_BYTES);

    expect(() =>
      executeApprovedPatchInputSchema.parse({
        incidentId: "inc_test_001",
        owner: "acme-org",
        repo: "worker-api",
        baseBranch: "main",
        unifiedDiff: SYNTHETIC_MULTI_HUNK_DIFF,
        diagnosisSummary: "Guard null payload.",
        unexpectedField: true,
      }),
    ).toThrow();
  });

  it("rejects maxTreeBytes exceeding the 25 MB ADR-008 cap", () => {
    expect(MAX_UNPACKED_TREE_BYTES).toBe(25 * 1024 * 1024);

    expect(() =>
      executeApprovedPatchInputSchema.parse({
        incidentId: "inc_test_002",
        owner: "acme-org",
        repo: "worker-api",
        baseBranch: "main",
        unifiedDiff: SYNTHETIC_MULTI_HUNK_DIFF,
        diagnosisSummary: "Fix null dereference.",
        maxTreeBytes: MAX_UNPACKED_TREE_BYTES + 1,
      }),
    ).toThrow();
  });

  it("validates strict PatchExecutionResult", () => {
    const result = patchExecutionResultSchema.parse({
      branchName: "juryrigg/fix-inc-test-001",
      commitSha: "abcdef1234567890",
      filesModified: ["src/handler.ts"],
      prNumber: 42,
      prUrl: "https://github.com/acme-org/worker-api/pull/42",
      teardownCompleted: true,
    });
    expect(result.prNumber).toBe(42);
  });
});

describe("applyUnifiedDiffToFiles", () => {
  it("applies multi-hunk edits cleanly without mutating the input map", () => {
    const originalFiles = {
      "src/handler.ts": SYNTHETIC_HANDLER_FILE,
      "src/untouched.ts": "export const ok = true;\n",
    };

    const result = applyUnifiedDiffToFiles(originalFiles, SYNTHETIC_MULTI_HUNK_DIFF);

    expect(result.filesModified).toEqual(["src/handler.ts"]);
    expect(result.filesCreated).toEqual([]);
    expect(result.filesDeleted).toEqual([]);
    expect(result.files["src/handler.ts"]).toContain(
      'if (raw === null) {\n    return "empty";\n  }',
    );
    expect(result.files["src/handler.ts"]).toContain("return `http-status:${code}`;");
    expect(result.files["src/untouched.ts"]).toBe("export const ok = true;\n");
    // Input object was not mutated.
    expect(originalFiles["src/handler.ts"]).toBe(SYNTHETIC_HANDLER_FILE);
  });

  it("supports file creation, file editing, and file deletion in a single diff", () => {
    const files = {
      "src/keep.ts": "export const version = 1;\n",
      "src/legacy.ts": "export const legacy = true;\n",
    };

    const diff = [
      "diff --git a/src/keep.ts b/src/keep.ts",
      "--- a/src/keep.ts",
      "+++ b/src/keep.ts",
      "@@ -1,1 +1,1 @@",
      "-export const version = 1;",
      "+export const version = 2;",
      "diff --git a/src/added.ts b/src/added.ts",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/src/added.ts",
      "@@ -0,0 +1,2 @@",
      "+export function greet(name: string): string {",
      "+  return `hello ${name}`;",
      "+}",
      "diff --git a/src/legacy.ts b/src/legacy.ts",
      "deleted file mode 100644",
      "--- a/src/legacy.ts",
      "+++ /dev/null",
      "@@ -1,1 +0,0 @@",
      "-export const legacy = true;",
    ];
    // Fix hunk count for src/added.ts (+1,3)
    diff[10] = "@@ -0,0 +1,3 @@";

    const result = applyUnifiedDiffToFiles(files, diff.join("\n"));

    expect(result.files["src/keep.ts"]).toBe("export const version = 2;\n");
    expect(result.files["src/added.ts"]).toBe(
      "export function greet(name: string): string {\n  return `hello ${name}`;\n}\n",
    );
    expect(Object.hasOwn(result.files, "src/legacy.ts")).toBe(false);
    expect(result.filesCreated).toEqual(["src/added.ts"]);
    expect(result.filesDeleted).toEqual(["src/legacy.ts"]);
    expect(result.filesModified).toEqual(["src/keep.ts", "src/added.ts", "src/legacy.ts"]);
  });

  it("preserves missing trailing newline when marked in diff", () => {
    const files = {
      "src/no-eof.ts": "const a = 1;",
    };
    const diff = [
      "--- a/src/no-eof.ts",
      "+++ b/src/no-eof.ts",
      "@@ -1 +1 @@",
      "-const a = 1;",
      "\\ No newline at end of file",
      "+const a = 2;",
      "\\ No newline at end of file",
    ].join("\n");

    const result = applyUnifiedDiffToFiles(files, diff);
    expect(result.files["src/no-eof.ts"]).toBe("const a = 2;");
  });

  it("throws structured PatchApplyError on context mismatch", () => {
    const files = {
      "src/handler.ts": "export function handleRequest() {\n  return 'different';\n}\n",
    };

    try {
      applyUnifiedDiffToFiles(files, SYNTHETIC_MULTI_HUNK_DIFF);
      expect.unreachable("Expected PatchApplyError to be thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(PatchApplyError);
      const patchError = error as PatchApplyError;
      expect(patchError.code).toBe("CONTEXT_MISMATCH");
      expect(patchError.filePath).toBe("src/handler.ts");
      expect(patchError.hunkIndex).toBe(0);
      expect(patchError.lineNumber).toBe(2);
    }
  });

  it("rejects path traversal, absolute paths, and .git metadata paths", () => {
    const forbiddenPaths = [
      "../secrets.txt",
      "src/../../etc/passwd",
      "/etc/passwd",
      "C:\\Windows\\win.ini",
      ".git/config",
    ];

    for (const badPath of forbiddenPaths) {
      const diff = ["--- /dev/null", `+++ b/${badPath}`, "@@ -0,0 +1,1 @@", "+pwned"].join("\n");

      let caught: unknown;
      try {
        applyUnifiedDiffToFiles({}, diff);
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(PatchApplyError);
      expect((caught as PatchApplyError).code).toBe("INVALID_PATH");
    }
  });

  it("enforces the 25 MB unpacked tree cap on both input and patched output", () => {
    // Test with a smaller custom cap first for speed, and also test the real 25 MB default cap.
    const smallFiles = {
      "src/big.txt": "a".repeat(200),
    };
    const smallDiff = [
      "--- a/src/big.txt",
      "+++ b/src/big.txt",
      "@@ -1 +1 @@",
      `-${"a".repeat(200)}`,
      `+${"b".repeat(500)}`,
    ].join("\n");

    expect(() =>
      applyUnifiedDiffToFiles(smallFiles, smallDiff, { maxTreeBytes: 100 }),
    ).toThrowError(PatchApplyError);

    try {
      applyUnifiedDiffToFiles(smallFiles, smallDiff, { maxTreeBytes: 300 });
      expect.unreachable("Expected TREE_SIZE_EXCEEDED after patching");
    } catch (error) {
      expect(error).toBeInstanceOf(PatchApplyError);
      expect((error as PatchApplyError).code).toBe("TREE_SIZE_EXCEEDED");
    }

    // Verify default 25 MB cap rejects an oversized tree.
    const oversizedFiles = {
      "assets/huge.bin": "x".repeat(MAX_UNPACKED_TREE_BYTES + 1),
    };
    try {
      applyUnifiedDiffToFiles(oversizedFiles, SYNTHETIC_MULTI_HUNK_DIFF);
      expect.unreachable("Expected TREE_SIZE_EXCEEDED for > 25 MB tree");
    } catch (error) {
      expect(error).toBeInstanceOf(PatchApplyError);
      expect((error as PatchApplyError).code).toBe("TREE_SIZE_EXCEEDED");
    }
  });
});

describe("normalizeArtifactsGitToken", () => {
  it("strips ?expires=<unix> suffix from Artifacts write tokens", () => {
    expect(normalizeArtifactsGitToken("art_tok_abc123?expires=1893456000")).toBe("art_tok_abc123");
    expect(normalizeArtifactsGitToken("art_tok_plain")).toBe("art_tok_plain");
    expect(normalizeArtifactsGitToken("art_tok_abc123?expires=1893456000&scope=write")).toBe(
      "art_tok_abc123?scope=write",
    );
  });

  it("rejects empty tokens or tokens that are only query parameters", () => {
    expect(() => normalizeArtifactsGitToken("")).toThrow();
    expect(() => normalizeArtifactsGitToken("   ")).toThrow();
    expect(() => normalizeArtifactsGitToken("?expires=1893456000")).toThrow();
  });
});

describe("assertNonDefaultTargetBranch", () => {
  it("strictly rejects main, master, defaultBranch, and refs/heads/ variants", () => {
    const forbiddenCases: Array<[string, string]> = [
      ["main", "main"],
      ["master", "main"],
      ["MAIN", "main"],
      ["refs/heads/main", "main"],
      ["refs/heads/master", "develop"],
      ["production", "production"],
      ["refs/heads/production", "production"],
    ];

    for (const [branch, defaultBranch] of forbiddenCases) {
      expect(() => assertNonDefaultTargetBranch(branch, defaultBranch)).toThrowError(
        ForbiddenTargetBranchError,
      );
    }
  });

  it("allows non-default patch and PR branches", () => {
    expect(() => assertNonDefaultTargetBranch("juryrigg/fix-inc-001", "main")).not.toThrow();
    expect(() => assertNonDefaultTargetBranch("feat/user-pr-branch", "production")).not.toThrow();
  });
});

describe("executeApprovedPatch", () => {
  it("runs new-PR flow with 1 write token, stripped ?expires=, single commit, and guaranteed teardown", async () => {
    const artifacts = createInMemoryArtifactsWorkspace({
      rawToken: "art_secret_token_xyz?expires=1893456000",
    });
    const gitRuntime = createInMemoryGitPatchRuntime({
      initialFiles: { "src/handler.ts": SYNTHETIC_HANDLER_FILE },
      commitSha: "1234567890abcdef1234567890abcdef12345678",
    });
    const github = createInMemoryGitHubPrPort({ nextPrNumber: 77 });

    const result = await executeApprovedPatch(
      {
        incidentId: "inc_01JTEST999",
        owner: "acme-org",
        repo: "worker-api",
        baseBranch: "main",
        defaultBranch: "main",
        unifiedDiff: SYNTHETIC_MULTI_HUNK_DIFF,
        diagnosisSummary: "Added null guard in handleRequest and normalized status prefix.",
        author: { name: "Juryrigg Test", email: "bot@example.test" },
      },
      { artifacts, gitRuntime, github },
    );

    const expectedBranch = buildPatchBranchName("inc_01JTEST999");
    expect(result).toEqual({
      branchName: expectedBranch,
      commitSha: "1234567890abcdef1234567890abcdef12345678",
      filesModified: ["src/handler.ts"],
      prNumber: 77,
      prUrl: "https://github.com/acme-org/worker-api/pull/77",
      teardownCompleted: true,
    });

    // ADR-005: exactly 1 shallow fork, 1 write token mint, and 1 teardown deletion.
    expect(artifacts.forks).toHaveLength(1);
    expect(artifacts.tokenMints).toHaveLength(1);
    expect(artifacts.deletions).toHaveLength(1);
    expect(artifacts.activeRepos.size).toBe(0);

    // ADR-008: ?expires= stripped before Git Smart HTTP auth.
    expect(gitRuntime.calls).toHaveLength(1);
    expect(gitRuntime.calls[0]?.gitToken).toBe("art_secret_token_xyz");
    expect(gitRuntime.calls[0]?.targetBranch).toBe(expectedBranch);
    expect(gitRuntime.pushedCommits).toHaveLength(1);
    expect(gitRuntime.getFiles()["src/handler.ts"]).toContain('return "empty";');

    // New PR opened against baseBranch.
    expect(github.createdPrs).toHaveLength(1);
    expect(github.createdPrs[0]?.headBranch).toBe(expectedBranch);
    expect(github.createdPrs[0]?.baseBranch).toBe("main");
    expect(github.comments).toHaveLength(0);
  });

  it("pushes to existingPrBranch and comments on existingPrNumber instead of opening a new PR", async () => {
    const artifacts = createInMemoryArtifactsWorkspace();
    const gitRuntime = createInMemoryGitPatchRuntime({
      initialFiles: { "src/handler.ts": SYNTHETIC_HANDLER_FILE },
    });
    const github = createInMemoryGitHubPrPort();

    const result = await executeApprovedPatch(
      {
        incidentId: "inc_pr_fix_1",
        owner: "acme-org",
        repo: "worker-api",
        baseBranch: "main",
        defaultBranch: "main",
        existingPrBranch: "feat/checkout-refactor",
        existingPrNumber: 55,
        unifiedDiff: SYNTHETIC_MULTI_HUNK_DIFF,
        diagnosisSummary: "Fixed null input crash introduced in PR #55.",
      },
      { artifacts, gitRuntime, github },
    );

    expect(result.branchName).toBe("feat/checkout-refactor");
    expect(result.prNumber).toBe(55);
    expect(result.prUrl).toBe("https://github.com/acme-org/worker-api/pull/55");
    expect(result.teardownCompleted).toBe(true);

    expect(github.createdPrs).toHaveLength(0);
    expect(github.comments).toHaveLength(1);
    expect(github.comments[0]?.prNumber).toBe(55);
    expect(artifacts.tokenMints).toHaveLength(1);
    expect(artifacts.deletions).toHaveLength(1);
  });

  it("refuses pushing to main, master, or defaultBranch before calling Artifacts", async () => {
    for (const [existingPrBranch, defaultBranch] of [
      ["main", "main"],
      ["master", "main"],
      ["release", "release"],
    ] as const) {
      const artifacts = createInMemoryArtifactsWorkspace();
      const gitRuntime = createInMemoryGitPatchRuntime({
        initialFiles: { "src/handler.ts": SYNTHETIC_HANDLER_FILE },
      });
      const github = createInMemoryGitHubPrPort();

      await expect(
        executeApprovedPatch(
          {
            incidentId: "inc_forbidden",
            owner: "acme-org",
            repo: "worker-api",
            baseBranch: defaultBranch,
            defaultBranch,
            existingPrBranch,
            unifiedDiff: SYNTHETIC_MULTI_HUNK_DIFF,
            diagnosisSummary: "Should never push to default branch.",
          },
          { artifacts, gitRuntime, github },
        ),
      ).rejects.toThrowError(ForbiddenTargetBranchError);

      expect(artifacts.forks).toHaveLength(0);
      expect(artifacts.tokenMints).toHaveLength(0);
      expect(artifacts.deletions).toHaveLength(0);
      expect(gitRuntime.calls).toHaveLength(0);
    }
  });

  it("always deletes the ephemeral Artifacts repo when mintWriteToken throws", async () => {
    const artifacts = createInMemoryArtifactsWorkspace({
      failOnMintToken: new Error("Artifacts quota exhausted"),
    });
    const gitRuntime = createInMemoryGitPatchRuntime({
      initialFiles: { "src/handler.ts": SYNTHETIC_HANDLER_FILE },
    });
    const github = createInMemoryGitHubPrPort();

    await expect(
      executeApprovedPatch(
        {
          incidentId: "inc_fail_mint",
          owner: "acme-org",
          repo: "worker-api",
          baseBranch: "main",
          unifiedDiff: SYNTHETIC_MULTI_HUNK_DIFF,
          diagnosisSummary: "Mint failure test.",
        },
        { artifacts, gitRuntime, github },
      ),
    ).rejects.toThrow("Artifacts quota exhausted");

    expect(artifacts.forks).toHaveLength(1);
    expect(artifacts.tokenMints).toHaveLength(1);
    expect(artifacts.deletions).toHaveLength(1);
    expect(artifacts.activeRepos.size).toBe(0);
    expect(gitRuntime.calls).toHaveLength(0);
  });

  it("always deletes the ephemeral Artifacts repo when diff apply or git push throws", async () => {
    const artifacts = createInMemoryArtifactsWorkspace();
    const gitRuntime = createInMemoryGitPatchRuntime({
      initialFiles: { "src/handler.ts": "completely different file contents\n" },
    });
    const github = createInMemoryGitHubPrPort();

    await expect(
      executeApprovedPatch(
        {
          incidentId: "inc_fail_apply",
          owner: "acme-org",
          repo: "worker-api",
          baseBranch: "main",
          unifiedDiff: SYNTHETIC_MULTI_HUNK_DIFF,
          diagnosisSummary: "Diff mismatch test.",
        },
        { artifacts, gitRuntime, github },
      ),
    ).rejects.toThrowError(PatchApplyError);

    expect(artifacts.tokenMints).toHaveLength(1);
    expect(artifacts.deletions).toHaveLength(1);
    expect(artifacts.activeRepos.size).toBe(0);
    expect(github.createdPrs).toHaveLength(0);

    // Also verify push failure triggers teardown.
    const artifactsPushFail = createInMemoryArtifactsWorkspace();
    const gitPushFail = createInMemoryGitPatchRuntime({
      initialFiles: { "src/handler.ts": SYNTHETIC_HANDLER_FILE },
      failOnPush: new Error("Smart HTTP 502 Bad Gateway"),
    });

    await expect(
      executeApprovedPatch(
        {
          incidentId: "inc_fail_push",
          owner: "acme-org",
          repo: "worker-api",
          baseBranch: "main",
          unifiedDiff: SYNTHETIC_MULTI_HUNK_DIFF,
          diagnosisSummary: "Push failure test.",
        },
        { artifacts: artifactsPushFail, gitRuntime: gitPushFail, github },
      ),
    ).rejects.toThrow("Smart HTTP 502 Bad Gateway");

    expect(artifactsPushFail.deletions).toHaveLength(1);
    expect(artifactsPushFail.activeRepos.size).toBe(0);
  });

  it("always deletes the ephemeral Artifacts repo when PR creation throws", async () => {
    const artifacts = createInMemoryArtifactsWorkspace();
    const gitRuntime = createInMemoryGitPatchRuntime({
      initialFiles: { "src/handler.ts": SYNTHETIC_HANDLER_FILE },
    });
    const github = createInMemoryGitHubPrPort({
      failOnCreatePr: new Error("GitHub API 422 Unprocessable Entity"),
    });

    await expect(
      executeApprovedPatch(
        {
          incidentId: "inc_fail_pr",
          owner: "acme-org",
          repo: "worker-api",
          baseBranch: "main",
          unifiedDiff: SYNTHETIC_MULTI_HUNK_DIFF,
          diagnosisSummary: "PR creation failure test.",
        },
        { artifacts, gitRuntime, github },
      ),
    ).rejects.toThrow("GitHub API 422 Unprocessable Entity");

    expect(artifacts.tokenMints).toHaveLength(1);
    expect(artifacts.deletions).toHaveLength(1);
    expect(artifacts.activeRepos.size).toBe(0);
  });

  it("rethrows primary error even if teardown also fails, and surfaces teardownError when main succeeds", async () => {
    // Case 1: main throws AND teardown throws -> primary error wins, teardown still attempted.
    const artifactsBothFail = createInMemoryArtifactsWorkspace({
      failOnDeleteRepo: new Error("Artifacts delete timeout"),
    });
    const gitRuntimeFail = createInMemoryGitPatchRuntime({
      initialFiles: { "src/handler.ts": SYNTHETIC_HANDLER_FILE },
      failOnPush: new Error("Primary git push error"),
    });
    const github = createInMemoryGitHubPrPort();

    await expect(
      executeApprovedPatch(
        {
          incidentId: "inc_both_fail",
          owner: "acme-org",
          repo: "worker-api",
          baseBranch: "main",
          unifiedDiff: SYNTHETIC_MULTI_HUNK_DIFF,
          diagnosisSummary: "Both fail test.",
        },
        { artifacts: artifactsBothFail, gitRuntime: gitRuntimeFail, github },
      ),
    ).rejects.toThrow("Primary git push error");

    expect(artifactsBothFail.deletions).toHaveLength(1);

    // Case 2: main succeeds AND teardown fails -> returns result with teardownCompleted: false + teardownError.
    const artifactsCleanupFail = createInMemoryArtifactsWorkspace({
      failOnDeleteRepo: new Error("Artifacts delete 503"),
    });
    const gitRuntimeOk = createInMemoryGitPatchRuntime({
      initialFiles: { "src/handler.ts": SYNTHETIC_HANDLER_FILE },
    });

    const result = await executeApprovedPatch(
      {
        incidentId: "inc_cleanup_fail",
        owner: "acme-org",
        repo: "worker-api",
        baseBranch: "main",
        unifiedDiff: SYNTHETIC_MULTI_HUNK_DIFF,
        diagnosisSummary: "Cleanup failure visibility test.",
      },
      { artifacts: artifactsCleanupFail, gitRuntime: gitRuntimeOk, github },
    );

    expect(result.prNumber).toBe(101);
    expect(result.teardownCompleted).toBe(false);
    expect(result.teardownError).toBe("Artifacts delete 503");
    expect(artifactsCleanupFail.deletions).toHaveLength(1);
  });
});
