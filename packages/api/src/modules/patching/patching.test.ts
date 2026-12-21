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

  it("applies the #76 apps/server/src/index.ts scenario when LLM hunk header is shifted earlier (@@ -39,7 vs actual line 44)", () => {
    const serverIndexLines = [
      'import { Hono } from "hono";', // 1
      'import { cors } from "hono/cors";', // 2
      "", // 3
      "interface Bindings {", // 4
      "  ENVIRONMENT: string;", // 5
      "  API_SECRET: string;", // 6
      "}", // 7
      "", // 8
      "const app = new Hono<{ Bindings: Bindings }>();", // 9
      "", // 10
      'app.use("*", cors());', // 11
      "", // 12
      'app.get("/health", (c) => {', // 13
      '  return c.json({ ok: true, env: c.env.ENVIRONMENT ?? "dev" });', // 14
      "});", // 15
      "", // 16
      'app.get("/api/version", (c) => {', // 17
      '  return c.json({ version: "1.0.0" });', // 18
      "});", // 19
      "", // 20
      'app.get("/api/posts", (c) => {', // 21
      '  return c.json({ posts: ["intro", "architecture"] });', // 22
      "});", // 23
      "", // 24
      'app.get("/api/projects", (c) => {', // 25
      '  return c.json({ projects: ["juryrigg"] });', // 26
      "});", // 27
      "", // 28
      'app.get("/api/contact", (c) => {', // 29
      '  return c.json({ email: "contact@example.test" });', // 30
      "});", // 31
      "", // 32
      'app.get("/api/status", (c) => {', // 33
      '  return c.json({ status: "operational" });', // 34
      "});", // 35
      "", // 36
      'app.get("/api/meta", (c) => {', // 37
      '  return c.json({ site: "example.test" });', // 38
      "});", // 39
      "", // 40
      'app.get("/api/metrics", (c) => {', // 41
      "  return c.json({ requests: 0 });", // 42
      "});", // 43
      'app.get("/api/crash", (c) => {', // 44 (actual start of hunk context)
      '  const raw = c.req.query("payload");', // 45
      "  const parsed = JSON.parse(raw!);", // 46
      "  return c.json({ parsed });", // 47
      "});", // 48
      "", // 49
      "export default app;", // 50
      "",
    ];

    const originalContent = serverIndexLines.join("\n");

    // LLM emitted @@ -39,7 +39,10 @@ (5 lines too early + slightly inaccurate line count).
    const shiftedLlmDiff = [
      "diff --git a/apps/server/src/index.ts b/apps/server/src/index.ts",
      "--- a/apps/server/src/index.ts",
      "+++ b/apps/server/src/index.ts",
      "@@ -39,7 +39,10 @@",
      ' app.get("/api/crash", (c) => {',
      '   const raw = c.req.query("payload");',
      "-  const parsed = JSON.parse(raw!);",
      "+  if (!raw) {",
      '+    return c.json({ error: "Missing payload query parameter" }, 400);',
      "+  }",
      "+  const parsed = JSON.parse(raw);",
      "   return c.json({ parsed });",
      " });",
      "",
    ].join("\n");

    const result = applyUnifiedDiffToFiles(
      { "apps/server/src/index.ts": originalContent },
      shiftedLlmDiff,
    );

    expect(result.filesModified).toEqual(["apps/server/src/index.ts"]);
    expect(result.files["apps/server/src/index.ts"]).toContain(
      '  if (!raw) {\n    return c.json({ error: "Missing payload query parameter" }, 400);\n  }\n  const parsed = JSON.parse(raw);',
    );
    // Surrounding lines remain untouched.
    expect(result.files["apps/server/src/index.ts"]).toContain('app.get("/api/metrics", (c) => {');
    expect(result.files["apps/server/src/index.ts"]).toContain("export default app;\n");
  });

  it("finds unique context when hunk header line number is shifted later (including past EOF)", () => {
    const original = [
      "const a = 1;",
      "const b = 2;",
      "const c = 3;",
      "const target = 4;",
      "const d = 5;",
      "const e = 6;",
      "",
    ].join("\n");

    // Header says line 25 (past EOF of a 6-line file), actual match is at line 3.
    const diff = [
      "--- a/src/math.ts",
      "+++ b/src/math.ts",
      "@@ -25,3 +25,3 @@",
      " const c = 3;",
      "-const target = 4;",
      "+const target = 40;",
      " const d = 5;",
    ].join("\n");

    const result = applyUnifiedDiffToFiles({ "src/math.ts": original }, diff);
    expect(result.files["src/math.ts"]).toBe(
      [
        "const a = 1;",
        "const b = 2;",
        "const c = 3;",
        "const target = 40;",
        "const d = 5;",
        "const e = 6;",
        "",
      ].join("\n"),
    );
  });

  it("tolerates understated and overstated oldCount/newCount in LLM hunk headers", () => {
    const original = [
      "export function alpha(): number {",
      "  const x = 1;",
      "  return x;",
      "}",
      "",
      "export function beta(): number {",
      "  const y = 2;",
      "  return y;",
      "}",
      "",
    ].join("\n");

    // Hunk 1 understates counts (-1,2 +1,2 vs actual -4/+5);
    // Hunk 2 overstates counts (-6,12 +7,15 vs actual -4/+4).
    const diff = [
      "--- a/src/funcs.ts",
      "+++ b/src/funcs.ts",
      "@@ -1,2 +1,2 @@",
      " export function alpha(): number {",
      "-  const x = 1;",
      "+  const x = 10;",
      "+  const bonus = 5;",
      "   return x;",
      " }",
      "@@ -6,12 +7,15 @@",
      " export function beta(): number {",
      "-  const y = 2;",
      "+  const y = 20;",
      "   return y;",
      " }",
    ].join("\n");

    const result = applyUnifiedDiffToFiles({ "src/funcs.ts": original }, diff);
    expect(result.files["src/funcs.ts"]).toBe(
      [
        "export function alpha(): number {",
        "  const x = 10;",
        "  const bonus = 5;",
        "  return x;",
        "}",
        "",
        "export function beta(): number {",
        "  const y = 20;",
        "  return y;",
        "}",
        "",
      ].join("\n"),
    );
  });

  it("fails closed with PatchApplyError when multiple equally close context matches exist", () => {
    const original = [
      "// header 1", // 1
      "// header 2", // 2
      "function dup() {", // 3 (match #1 at line 3, distance 4 from line 7)
      "  return 1;", // 4
      "}", // 5
      "// spacer 1", // 6
      "// spacer 2", // 7 (expected oldStart)
      "// spacer 3", // 8
      "// spacer 4", // 9
      "// spacer 5", // 10
      "function dup() {", // 11 (match #2 at line 11, distance 4 from line 7)
      "  return 1;", // 12
      "}", // 13
      "",
    ].join("\n");

    const ambiguousDiff = [
      "--- a/src/dup.ts",
      "+++ b/src/dup.ts",
      "@@ -7,3 +7,3 @@",
      " function dup() {",
      "-  return 1;",
      "+  return 2;",
      " }",
    ].join("\n");

    try {
      applyUnifiedDiffToFiles({ "src/dup.ts": original }, ambiguousDiff);
      expect.unreachable("Expected PatchApplyError on ambiguous equidistant matches");
    } catch (error) {
      expect(error).toBeInstanceOf(PatchApplyError);
      const patchError = error as PatchApplyError;
      expect(patchError.code).toBe("CONTEXT_MISMATCH");
      expect(patchError.filePath).toBe("src/dup.ts");
      expect(patchError.hunkIndex).toBe(0);
      expect(patchError.message).toContain("Ambiguous");
      expect(patchError.details?.candidateLines).toEqual([3, 11]);
    }
  });

  it("picks the uniquely closest match when duplicate blocks are at different distances", () => {
    const original = [
      "// top", // 1
      "function dup() {", // 2 (distance 2 from line 4)
      "  return 1;", // 3
      "}", // 4
      "// mid 1", // 5
      "// mid 2", // 6
      "// mid 3", // 7
      "// mid 4", // 8
      "function dup() {", // 9 (distance 5 from line 4)
      "  return 1;", // 10
      "}", // 11
      "",
    ].join("\n");

    const diff = [
      "--- a/src/dup.ts",
      "+++ b/src/dup.ts",
      "@@ -4,3 +4,3 @@",
      " function dup() {",
      "-  return 1;",
      "+  return 99;",
      " }",
    ].join("\n");

    const result = applyUnifiedDiffToFiles({ "src/dup.ts": original }, diff);
    expect(result.files["src/dup.ts"]).toBe(
      [
        "// top",
        "function dup() {",
        "  return 99;",
        "}",
        "// mid 1",
        "// mid 2",
        "// mid 3",
        "// mid 4",
        "function dup() {",
        "  return 1;",
        "}",
        "",
      ].join("\n"),
    );
  });

  it("trims optional trailing empty context lines emitted by an LLM and handles blank separators between hunks", () => {
    const original = [
      "export const first = 1;",
      "export const second = 2;",
      "export const third = 3;",
      "export const fourth = 4;",
      "",
    ].join("\n");

    // Hunk 1 has an extra trailing " " (empty context line) even though line 3 is not blank,
    // followed by a blank separator line "" before Hunk 2, which also has a trailing " " at EOF.
    const diff = [
      "--- a/src/values.ts",
      "+++ b/src/values.ts",
      "@@ -1,3 +1,3 @@",
      " export const first = 1;",
      "-export const second = 2;",
      "+export const second = 20;",
      " ",
      "",
      "@@ -3,3 +3,3 @@",
      " export const third = 3;",
      "-export const fourth = 4;",
      "+export const fourth = 40;",
      " ",
    ].join("\n");

    const result = applyUnifiedDiffToFiles({ "src/values.ts": original }, diff);
    expect(result.files["src/values.ts"]).toBe(
      [
        "export const first = 1;",
        "export const second = 20;",
        "export const third = 3;",
        "export const fourth = 40;",
        "",
      ].join("\n"),
    );
  });

  it("applies multi-hunk LLM diffs with systematic line shifts and rejects out-of-order overlapping hunks", () => {
    const original = [
      "// banner 1", // 1
      "// banner 2", // 2
      "// banner 3", // 3
      "// banner 4", // 4
      "export function stepOne() {", // 5
      "  return 'one';", // 6
      "}", // 7
      "", // 8
      "export function middle() {", // 9
      "  return 'mid';", // 10
      "}", // 11
      "", // 12
      "export function stepTwo() {", // 13
      "  return 'two';", // 14
      "}", // 15
      "",
    ].join("\n");

    // Both hunks shifted 4 lines earlier than actual file positions (lines 5 and 13).
    const shiftedMultiHunk = [
      "--- a/src/steps.ts",
      "+++ b/src/steps.ts",
      "@@ -1,3 +1,3 @@",
      " export function stepOne() {",
      "-  return 'one';",
      "+  return 'ONE';",
      " }",
      "@@ -9,3 +9,3 @@",
      " export function stepTwo() {",
      "-  return 'two';",
      "+  return 'TWO';",
      " }",
    ].join("\n");

    const result = applyUnifiedDiffToFiles({ "src/steps.ts": original }, shiftedMultiHunk);
    expect(result.files["src/steps.ts"]).toContain("return 'ONE';");
    expect(result.files["src/steps.ts"]).toContain("return 'mid';");
    expect(result.files["src/steps.ts"]).toContain("return 'TWO';");

    // Reversed hunks (stepTwo before stepOne) must fail closed because stepOne is before cursor.
    const reversedMultiHunk = [
      "--- a/src/steps.ts",
      "+++ b/src/steps.ts",
      "@@ -13,3 +13,3 @@",
      " export function stepTwo() {",
      "-  return 'two';",
      "+  return 'TWO';",
      " }",
      "@@ -5,3 +5,3 @@",
      " export function stepOne() {",
      "-  return 'one';",
      "+  return 'ONE';",
      " }",
    ].join("\n");

    try {
      applyUnifiedDiffToFiles({ "src/steps.ts": original }, reversedMultiHunk);
      expect.unreachable("Expected PatchApplyError for out-of-order hunks");
    } catch (error) {
      expect(error).toBeInstanceOf(PatchApplyError);
      expect((error as PatchApplyError).code).toBe("CONTEXT_MISMATCH");
      expect((error as PatchApplyError).hunkIndex).toBe(1);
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

    // ADR-008: ?expires= stripped before Git Smart HTTP auth, and pushUrl targets GitHub.
    expect(gitRuntime.calls).toHaveLength(1);
    expect(gitRuntime.calls[0]?.gitToken).toBe("art_secret_token_xyz");
    expect(gitRuntime.calls[0]?.pushUrl).toBe("https://github.com/acme-org/worker-api.git");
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
