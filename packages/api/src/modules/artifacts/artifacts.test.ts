import { describe, expect, it, vi } from "vite-plus/test";
import { ZodError } from "zod";

import {
  ARTIFACTS_READ_FILE_OPS,
  artifactRepoRefSchema,
  collectCandidateFilePaths,
  createInMemoryArtifactsReader,
  DEFAULT_INSPECT_LIMITS,
  extractStackTraceFilePaths,
  formatArtifactRepoKey,
  inspectCodeLimitsSchema,
  inspectIncidentCode,
  inspectIncidentCodeInputSchema,
  normalizeCandidateFilePath,
  resolveMonorepoPath,
  type ArtifactRepoRef,
  type ArtifactsReaderPort,
} from "./index";

const SYNTHETIC_REPO_REF: ArtifactRepoRef = {
  owner: "acme-test",
  repo: "billing-worker",
  ref: "a1b2c3d4",
};

const SYNTHETIC_WORKER_STACK_TRACE = [
  "TypeError: Cannot read properties of undefined (reading 'customerId')",
  "    at parseInvoice (src/modules/billing/invoice.ts:42:17)",
  "    at async handleWebhook (file:///src/http/routes/webhooks.ts:88:9)",
  "    at /packages/api/src/modules/incidents/incidents.service.ts:15:3",
  "    at Object.fetch (./src/index.ts:12:5)",
  "    at async Router.handle (node_modules/hono/dist/hono-base.js:120:10)",
  "    at validateSchema (packages/api/node_modules/zod/lib/types.js:55:2)",
  "    at processTicksAndRejections (node:internal/process/task_queues:95:5)",
  "    at dispatchFetch (cloudflare:workers:1:1)",
  "    at eval (<anonymous>)",
  "    at fetchAsset (https://cdn.example.test/assets/app.js:1:200)",
  "    at readSecrets (../../etc/passwd:1:1)",
  "    at parseInvoice (src/modules/billing/invoice.ts:42:17)",
].join("\n");

describe("artifacts.schemas", () => {
  it("validates valid repo refs and rejects unknown keys or unsafe values", () => {
    expect(artifactRepoRefSchema.parse(SYNTHETIC_REPO_REF)).toEqual(SYNTHETIC_REPO_REF);

    expect(() =>
      artifactRepoRefSchema.parse({
        ...SYNTHETIC_REPO_REF,
        extraField: "unexpected",
      }),
    ).toThrow(ZodError);

    expect(() =>
      artifactRepoRefSchema.parse({
        owner: "../evil",
        repo: "billing-worker",
        ref: "main",
      }),
    ).toThrow(ZodError);

    expect(() =>
      artifactRepoRefSchema.parse({
        owner: "acme-test",
        repo: "billing-worker",
        ref: "main..HEAD",
      }),
    ).toThrow(ZodError);
  });

  it("enforces strict mode on input and limits schemas", () => {
    expect(inspectCodeLimitsSchema.parse({})).toEqual(DEFAULT_INSPECT_LIMITS);

    expect(() => inspectCodeLimitsSchema.parse({ maxFiles: 0 })).toThrow(ZodError);
    expect(() => inspectCodeLimitsSchema.parse({ maxBytesPerFile: -10 })).toThrow(ZodError);
    expect(() => inspectCodeLimitsSchema.parse({ maxFiles: 2, unknownCap: 10 })).toThrow(ZodError);

    expect(() =>
      inspectIncidentCodeInputSchema.parse({
        repo: SYNTHETIC_REPO_REF,
        unexpected: true,
      }),
    ).toThrow(ZodError);
  });
});

describe("stack-files", () => {
  it("normalizes leading ./, /, file://, backslashes, and strips line/column numbers", () => {
    expect(normalizeCandidateFilePath("./src/index.ts:12:4")).toBe("src/index.ts");
    expect(normalizeCandidateFilePath("/src/http/app.ts:99")).toBe("src/http/app.ts");
    expect(normalizeCandidateFilePath("file:///packages/api/src/index.ts:10:2")).toBe(
      "packages/api/src/index.ts",
    );
    expect(normalizeCandidateFilePath("file://localhost/src/worker.ts?t=12345:18:6")).toBe(
      "src/worker.ts",
    );
    expect(normalizeCandidateFilePath("src\\modules\\billing\\charge.ts:20:5")).toBe(
      "src/modules/billing/charge.ts",
    );
  });

  it("filters out node_modules, runtime internals, external URLs, and path traversal", () => {
    const rejectedSamples = [
      "node_modules/hono/dist/index.js:10:1",
      "packages/api/node_modules/zod/index.js:2:1",
      "node:internal/process/task_queues:95:5",
      "node:fs:1:1",
      "cloudflare:workers:1:1",
      "workerd:internal:1:1",
      "bun:main:1:1",
      "internal/modules/cjs/loader.js:1:1",
      "https://cdn.example.test/bundle.js:1:1",
      "http://localhost:3000/src/app.ts:1:1",
      "<anonymous>",
      "eval",
      "../secrets.env",
      "src/../../etc/passwd",
      "..",
      "C:\\Users\\dev\\repo\\src\\index.ts:10:1",
      "src/file\0.ts",
    ];

    for (const sample of rejectedSamples) {
      expect(normalizeCandidateFilePath(sample), `expected null for ${sample}`).toBeNull();
    }
  });

  it("extracts deduplicated repo-relative paths from V8/Workers and JSC/Bun stack traces", () => {
    expect(extractStackTraceFilePaths(SYNTHETIC_WORKER_STACK_TRACE)).toEqual([
      "src/modules/billing/invoice.ts",
      "src/http/routes/webhooks.ts",
      "packages/api/src/modules/incidents/incidents.service.ts",
      "src/index.ts",
    ]);

    const jscTrace = [
      "chargeCustomer@src/modules/billing/charge.ts:31:8",
      "@file:///src/worker.ts:7:2",
      "internal@node:internal/streams/readable:12:4",
      "vendor@node_modules/pkg/index.js:1:1",
    ].join("\n");

    expect(extractStackTraceFilePaths(jscTrace)).toEqual([
      "src/modules/billing/charge.ts",
      "src/worker.ts",
    ]);
  });

  it("merges stack trace, PR changed files, and candidate paths while recording rejected explicit paths", () => {
    const collected = collectCandidateFilePaths({
      stackTrace: "    at handle (src/index.ts:10:2)",
      changedFiles: [
        "./src/index.ts",
        "src/routes/health.ts",
        "../outside.ts",
        "node_modules/foo/bar.js",
      ],
      candidatePaths: ["packages/api/src/index.ts", "cloudflare:workers"],
    });

    expect(collected.paths).toEqual([
      "src/index.ts",
      "src/routes/health.ts",
      "packages/api/src/index.ts",
    ]);
    expect(collected.rejectedPaths).toEqual([
      "../outside.ts",
      "node_modules/foo/bar.js",
      "cloudflare:workers",
    ]);
  });
});

describe("artifacts.ports (createInMemoryArtifactsReader)", () => {
  it("supports flat and repo-scoped fixtures and exposes only readFile", async () => {
    const flatReader = createInMemoryArtifactsReader({
      "src/index.ts": "export const ok = true;",
    });

    expect(await flatReader.readFile(SYNTHETIC_REPO_REF, "src/index.ts")).toBe(
      "export const ok = true;",
    );
    expect(await flatReader.readFile(SYNTHETIC_REPO_REF, "src/missing.ts")).toBeNull();
    expect(flatReader.calls).toHaveLength(2);
    expect("clone" in flatReader).toBe(false);
    expect("fetch" in flatReader).toBe(false);
    expect("writeFile" in flatReader).toBe(false);

    const repoKey = formatArtifactRepoKey(SYNTHETIC_REPO_REF);
    const scopedReader = createInMemoryArtifactsReader({
      [repoKey]: {
        "src/worker.ts": "export default { fetch() {} };",
      },
    });

    expect(await scopedReader.readFile(SYNTHETIC_REPO_REF, "src/worker.ts")).toBe(
      "export default { fetch() {} };",
    );
    expect(
      await scopedReader.readFile({ ...SYNTHETIC_REPO_REF, ref: "other-ref" }, "src/worker.ts"),
    ).toBeNull();
  });
});

describe("inspectIncidentCode", () => {
  it("reads only extracted/requested files via readFile, skips missing files, and calculates estimatedOps", async () => {
    const reader = createInMemoryArtifactsReader({
      [formatArtifactRepoKey(SYNTHETIC_REPO_REF)]: {
        "src/modules/billing/invoice.ts": "export function parseInvoice() { return 1; }",
        "src/index.ts": "export default { fetch() { return new Response('ok'); } };",
      },
    });
    const readFileSpy = vi.spyOn(reader, "readFile");

    const result = await inspectIncidentCode(
      {
        repo: SYNTHETIC_REPO_REF,
        stackTrace: SYNTHETIC_WORKER_STACK_TRACE,
        changedFiles: ["src/modules/billing/invoice.ts", "../escape.ts"],
      },
      reader,
    );

    expect(readFileSpy).toHaveBeenCalledTimes(4);
    expect(result.filesReadCount).toBe(4);
    expect(result.estimatedOps).toBe(Number((4 * ARTIFACTS_READ_FILE_OPS).toFixed(4)));
    expect(result.estimatedOps).toBe(0.04);

    expect(result.files).toEqual([
      {
        path: "src/modules/billing/invoice.ts",
        content: "export function parseInvoice() { return 1; }",
        truncated: false,
        byteSize: 44,
      },
      {
        path: "src/index.ts",
        content: "export default { fetch() { return new Response('ok'); } };",
        truncated: false,
        byteSize: 58,
      },
    ]);

    expect(result.skippedPaths).toEqual([
      "../escape.ts",
      "src/http/routes/webhooks.ts",
      "packages/api/src/modules/incidents/incidents.service.ts",
    ]);
  });

  it("enforces maxFiles cap without invoking readFile beyond the cap", async () => {
    const fixture: Record<string, string> = {};
    const changedFiles: string[] = [];

    for (let i = 1; i <= 12; i += 1) {
      const path = `src/file-${i}.ts`;
      fixture[path] = `export const n = ${i};`;
      changedFiles.push(path);
    }

    const reader = createInMemoryArtifactsReader(fixture);
    const result = await inspectIncidentCode(
      {
        repo: SYNTHETIC_REPO_REF,
        changedFiles,
      },
      reader,
    );

    expect(result.filesReadCount).toBe(DEFAULT_INSPECT_LIMITS.maxFiles);
    expect(reader.calls).toHaveLength(DEFAULT_INSPECT_LIMITS.maxFiles);
    expect(result.files).toHaveLength(DEFAULT_INSPECT_LIMITS.maxFiles);
    expect(result.skippedPaths).toEqual([
      "src/file-9.ts",
      "src/file-10.ts",
      "src/file-11.ts",
      "src/file-12.ts",
    ]);
    expect(result.estimatedOps).toBe(0.08);
  });

  it("enforces maxBytesPerFile with UTF-8 safe truncation and sets truncated=true", async () => {
    // Each rocket emoji is 4 UTF-8 bytes
    const content = "ab🚀🚀🚀cd";
    const reader = createInMemoryArtifactsReader({
      "src/unicode.ts": content,
    });

    const result = await inspectIncidentCode(
      {
        repo: SYNTHETIC_REPO_REF,
        candidatePaths: ["src/unicode.ts"],
      },
      reader,
      { maxBytesPerFile: 7 },
    );

    expect(result.files).toHaveLength(1);
    const snippet = result.files[0];
    expect(snippet?.truncated).toBe(true);
    // "ab" (2 bytes) + first "🚀" (4 bytes) = 6 bytes; second "🚀" would exceed 7 bytes
    expect(snippet?.content).toBe("ab🚀");
    expect(snippet?.byteSize).toBe(6);
    expect(snippet?.content.includes("\uFFFD")).toBe(false);
  });

  it("enforces maxTotalBytes across multiple files and stops reading once exhausted", async () => {
    const reader = createInMemoryArtifactsReader({
      "src/a.ts": "a".repeat(20),
      "src/b.ts": "b".repeat(20),
      "src/c.ts": "c".repeat(20),
    });

    const result = await inspectIncidentCode(
      {
        repo: SYNTHETIC_REPO_REF,
        changedFiles: ["src/a.ts", "src/b.ts", "src/c.ts"],
      },
      reader,
      { maxFiles: 8, maxBytesPerFile: 50, maxTotalBytes: 30 },
    );

    expect(result.filesReadCount).toBe(2);
    expect(reader.calls).toHaveLength(2);
    expect(result.files).toEqual([
      { path: "src/a.ts", content: "a".repeat(20), truncated: false, byteSize: 20 },
      { path: "src/b.ts", content: "b".repeat(10), truncated: true, byteSize: 10 },
    ]);
    expect(result.skippedPaths).toEqual(["src/c.ts"]);
    expect(result.estimatedOps).toBe(0.02);
  });

  it("avoids floating-point drift in estimatedOps (e.g. 3 reads = 0.03)", async () => {
    const customReader: ArtifactsReaderPort = {
      async readFile(_repoRef, filePath) {
        return `// ${filePath}`;
      },
    };

    const result = await inspectIncidentCode(
      {
        repo: SYNTHETIC_REPO_REF,
        changedFiles: ["src/1.ts", "src/2.ts", "src/3.ts"],
      },
      customReader,
    );

    expect(result.filesReadCount).toBe(3);
    expect(result.estimatedOps).toBe(0.03);
  });

  it("resolves monorepo package-relative paths via resolvePath and stores repo-root paths in result.files", async () => {
    const reader = createInMemoryArtifactsReader({
      [formatArtifactRepoKey(SYNTHETIC_REPO_REF)]: {
        "apps/server/src/index.ts": "export function startServer() { return 1; }\n",
        "apps/web/src/index.ts": "export function mountWeb() { return 2; }\n",
      },
    });

    const result = await inspectIncidentCode(
      {
        repo: SYNTHETIC_REPO_REF,
        errorMessage: "Scope failed /home/runner/work/monorepo/apps/server",
        stackTrace: 'src/index.ts:61:20: ERROR: Expected ")" but found ";"',
      },
      reader,
    );

    expect(result.files).toEqual([
      {
        path: "apps/server/src/index.ts",
        content: "export function startServer() { return 1; }\n",
        truncated: false,
        byteSize: 44,
      },
    ]);
    expect(result.filesReadCount).toBe(2);
    expect(result.skippedPaths).toEqual([]);
  });

  it("fails closed when multiple monorepo paths match and error context is ambiguous", async () => {
    const reader = createInMemoryArtifactsReader({
      [formatArtifactRepoKey(SYNTHETIC_REPO_REF)]: {
        "apps/server/src/index.ts": "export const server = true;\n",
        "apps/web/src/index.ts": "export const web = true;\n",
      },
    });

    const result = await inspectIncidentCode(
      {
        repo: SYNTHETIC_REPO_REF,
        errorMessage: "Build failed with syntax error",
        stackTrace: 'src/index.ts:61:20: ERROR: Expected ")" but found ";"',
      },
      reader,
    );

    expect(result.files).toEqual([]);
    expect(result.filesReadCount).toBe(1);
    expect(result.skippedPaths).toEqual(["src/index.ts"]);
  });
});

describe("resolveMonorepoPath", () => {
  const monorepoTree = [
    "package.json",
    "apps/server/src/index.ts",
    "apps/web/src/index.ts",
    "packages/api/src/client.ts",
    "node_modules/some-pkg/src/index.ts",
  ];

  it("returns the unique repo-root path when exactly 1 blob matches", () => {
    expect(resolveMonorepoPath(monorepoTree, "src/client.ts")).toBe("packages/api/src/client.ts");
    expect(resolveMonorepoPath(monorepoTree, "./src/client.ts")).toBe("packages/api/src/client.ts");
  });

  it("disambiguates multiple matches using workspace/scope tokens like 'Scope failed .../server'", () => {
    expect(
      resolveMonorepoPath(monorepoTree, "src/index.ts", {
        errorText: 'Scope failed .../server\nsrc/index.ts:61:20: ERROR: Expected ")"',
      }),
    ).toBe("apps/server/src/index.ts");

    expect(
      resolveMonorepoPath(monorepoTree, "src/index.ts", {
        errorText: "apps/web:build failed at src/index.ts:10:4",
      }),
    ).toBe("apps/web/src/index.ts");
  });

  it("prefers exact full package prefix over leaf-segment tie", () => {
    const collidingLeafTree = ["apps/server/src/index.ts", "packages/server/src/index.ts"];

    expect(
      resolveMonorepoPath(collidingLeafTree, "src/index.ts", {
        errorText: "apps/server:build failed at src/index.ts:5:1",
      }),
    ).toBe("apps/server/src/index.ts");

    // Tied leaf segment without full prefix -> fail closed
    expect(
      resolveMonorepoPath(collidingLeafTree, "src/index.ts", {
        errorText: "Scope failed .../server",
      }),
    ).toBeNull();
  });

  it("fails closed (returns null) when 0 matches exist or multiple matches remain ambiguous", () => {
    expect(resolveMonorepoPath(monorepoTree, "src/missing.ts")).toBeNull();
    expect(resolveMonorepoPath(monorepoTree, "src/index.ts")).toBeNull();
    expect(
      resolveMonorepoPath(monorepoTree, "src/index.ts", {
        errorText: "SyntaxError: Unexpected token in src/index.ts",
      }),
    ).toBeNull();
    expect(
      resolveMonorepoPath(monorepoTree, "src/index.ts", {
        errorText: "Both server and web failed",
      }),
    ).toBeNull();
  });
});
