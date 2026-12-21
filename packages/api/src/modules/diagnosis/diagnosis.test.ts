import { describe, expect, it } from "vite-plus/test";
import { ZodError } from "zod";

import {
  createFakeWorkersAi,
  DEFAULT_WORKERS_AI_MODEL,
  DiagnosisAiResponseError,
  extractAndValidateJson,
} from "./diagnosis.ports";
import {
  diagnosisContextSchema,
  pass1VerificationResultSchema,
  pass2PatchResultSchema,
  twoPassDiagnosisResultSchema,
  type DiagnosisContext,
} from "./diagnosis.schemas";
import {
  isSensitiveFilePath,
  redactSecrets,
  runTwoPassDiagnosis,
  validateUnifiedDiff,
} from "./diagnosis.service";

const SYNTHETIC_CODE_BUG_CONTEXT: DiagnosisContext = {
  title: "TypeError in billing-worker invoice calculator",
  errorMessage: "Cannot read properties of undefined (reading 'amountCents')",
  stackTrace: [
    "TypeError: Cannot read properties of undefined (reading 'amountCents')",
    "    at calculateInvoiceTotal (src/billing/invoice.ts:14:22)",
    "    at handleCheckout (src/handlers/checkout.ts:48:18)",
  ].join("\n"),
  source: "cloudflare_logpush",
  serviceName: "billing-worker",
  fileSnippets: [
    {
      path: "src/billing/invoice.ts",
      startLine: 10,
      endLine: 18,
      content: [
        "export function calculateInvoiceTotal(items: Array<{ amountCents?: number } | undefined>) {",
        "  let total = 0;",
        "  for (const item of items) {",
        "    total += item.amountCents ?? 0;",
        "  }",
        "  return total;",
        "}",
      ].join("\n"),
    },
  ],
};

const SYNTHETIC_TRANSIENT_CONTEXT: DiagnosisContext = {
  title: "Upstream 503 from payment-gateway.example.test",
  errorMessage:
    "FetchError: 503 Service Unavailable from https://api.payment-gateway.example.test/v1/charge",
  stackTrace: [
    "FetchError: 503 Service Unavailable",
    "    at fetchPaymentGateway (src/clients/payment.ts:27:11)",
  ].join("\n"),
  source: "cloudflare_logpush",
  serviceName: "billing-worker",
  fileSnippets: [
    {
      path: "src/clients/payment.ts",
      startLine: 20,
      endLine: 32,
      content: [
        "export async function fetchPaymentGateway(payload: unknown) {",
        "  const res = await fetch('https://api.payment-gateway.example.test/v1/charge', {",
        "    method: 'POST',",
        "    body: JSON.stringify(payload),",
        "  });",
        "  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);",
        "  return res.json();",
        "}",
      ].join("\n"),
    },
  ],
};

const VALID_UNIFIED_DIFF = [
  "--- a/src/billing/invoice.ts",
  "+++ b/src/billing/invoice.ts",
  "@@ -11,5 +11,5 @@ export function calculateInvoiceTotal(items: Array<{ amountCents?: number } | un",
  "   let total = 0;",
  "   for (const item of items) {",
  "-    total += item.amountCents ?? 0;",
  "+    total += item?.amountCents ?? 0;",
  "   }",
  "   return total;",
].join("\n");

describe("diagnosis.schemas", () => {
  it("validates strict DiagnosisContext and rejects unknown keys", () => {
    const parsed = diagnosisContextSchema.parse(SYNTHETIC_CODE_BUG_CONTEXT);
    expect(parsed.serviceName).toBe("billing-worker");
    expect(parsed.fileSnippets).toHaveLength(1);

    expect(() =>
      diagnosisContextSchema.parse({
        ...SYNTHETIC_CODE_BUG_CONTEXT,
        unexpectedKey: "should-fail",
      }),
    ).toThrow(ZodError);
  });

  it("enforces strict schemas on Pass 1, Pass 2, and combined results", () => {
    expect(() =>
      pass1VerificationResultSchema.parse({
        isCodeBug: true,
        confidence: "certain",
        reasoning: "Null dereference",
        suspectedFiles: ["src/billing/invoice.ts"],
      }),
    ).toThrow(ZodError);

    expect(() =>
      pass2PatchResultSchema.parse({
        summary: "Guard undefined item",
        unifiedDiff: VALID_UNIFIED_DIFF,
        affectedFiles: [],
      }),
    ).toThrow(ZodError);

    const combined = twoPassDiagnosisResultSchema.parse({
      model: DEFAULT_WORKERS_AI_MODEL,
      pass1: {
        isCodeBug: false,
        confidence: "high",
        reasoning: "Transient 503 from upstream payment gateway.",
        suspectedFiles: [],
      },
      skippedPatchReason: "Transient upstream failure.",
    });
    expect(combined.pass2).toBeUndefined();
  });
});

describe("extractAndValidateJson", () => {
  it("parses JSON wrapped in markdown code fences", () => {
    const raw = [
      "Here is the verification result:",
      "```json",
      JSON.stringify({
        isCodeBug: true,
        confidence: "high",
        reasoning: "item can be undefined in calculateInvoiceTotal.",
        suspectedFiles: ["src/billing/invoice.ts"],
      }),
      "```",
    ].join("\n");

    const parsed = extractAndValidateJson(raw, pass1VerificationResultSchema);
    expect(parsed.isCodeBug).toBe(true);
    expect(parsed.confidence).toBe("high");
  });

  it("accepts and strips extra JSON keys on Pass 1 and Pass 2 Workers AI responses", () => {
    const pass1 = extractAndValidateJson(
      JSON.stringify({
        isCodeBug: true,
        confidence: "high",
        reasoning: "item can be undefined in calculateInvoiceTotal.",
        suspectedFiles: ["src/billing/invoice.ts"],
        extraHallucinatedField: true,
        notes: "Additional LLM commentary",
      }),
      pass1VerificationResultSchema,
    );
    expect(pass1).toEqual({
      isCodeBug: true,
      confidence: "high",
      reasoning: "item can be undefined in calculateInvoiceTotal.",
      suspectedFiles: ["src/billing/invoice.ts"],
    });

    const pass2 = extractAndValidateJson(
      JSON.stringify({
        summary: "Guard undefined item with optional chaining.",
        unifiedDiff: VALID_UNIFIED_DIFF,
        affectedFiles: ["src/billing/invoice.ts"],
        explanation: "Extra field emitted by Workers AI",
      }),
      pass2PatchResultSchema,
    );
    expect(pass2).toEqual({
      summary: "Guard undefined item with optional chaining.",
      unifiedDiff: VALID_UNIFIED_DIFF,
      affectedFiles: ["src/billing/invoice.ts"],
    });
  });

  it("rejects empty, malformed, and schema-invalid responses with DiagnosisAiResponseError", () => {
    expect(() => extractAndValidateJson("   ", pass1VerificationResultSchema)).toThrow(
      DiagnosisAiResponseError,
    );

    try {
      extractAndValidateJson("Not JSON at all, sorry!", pass1VerificationResultSchema);
      expect.unreachable("Should have thrown INVALID_JSON");
    } catch (error) {
      expect(error).toBeInstanceOf(DiagnosisAiResponseError);
      expect((error as DiagnosisAiResponseError).code).toBe("INVALID_JSON");
    }

    try {
      extractAndValidateJson(
        JSON.stringify({
          isCodeBug: true,
          confidence: "certain",
          reasoning: "Invalid confidence enum value",
          suspectedFiles: ["src/billing/invoice.ts"],
        }),
        pass1VerificationResultSchema,
      );
      expect.unreachable("Should have thrown SCHEMA_VALIDATION_FAILED");
    } catch (error) {
      expect(error).toBeInstanceOf(DiagnosisAiResponseError);
      expect((error as DiagnosisAiResponseError).code).toBe("SCHEMA_VALIDATION_FAILED");
    }
  });
});

describe("validateUnifiedDiff and sensitive file protection", () => {
  it("accepts a minimal valid unified diff and returns affected files", () => {
    const validated = validateUnifiedDiff(VALID_UNIFIED_DIFF);
    expect(validated.affectedFiles).toEqual(["src/billing/invoice.ts"]);
    expect(validated.normalizedDiff).toContain("@@ -11,5 +11,5 @@");
  });

  it("rejects empty diffs and malformed diffs", () => {
    expect(() => validateUnifiedDiff("   \n  ")).toThrow(DiagnosisAiResponseError);

    expect(() => validateUnifiedDiff("Just a plain text suggestion without diff headers.")).toThrow(
      DiagnosisAiResponseError,
    );

    // Missing +++ header
    expect(() =>
      validateUnifiedDiff("--- a/src/billing/invoice.ts\n@@ -1,1 +1,1 @@\n-a\n+b"),
    ).toThrow(DiagnosisAiResponseError);

    // Missing @@ hunk header
    expect(() =>
      validateUnifiedDiff("--- a/src/billing/invoice.ts\n+++ b/src/billing/invoice.ts\n-a\n+b"),
    ).toThrow(DiagnosisAiResponseError);

    // Hunk with only context lines and no actual +/- edits
    expect(() =>
      validateUnifiedDiff(
        [
          "--- a/src/billing/invoice.ts",
          "+++ b/src/billing/invoice.ts",
          "@@ -1,2 +1,2 @@",
          " const a = 1;",
          " const b = 2;",
        ].join("\n"),
      ),
    ).toThrow(DiagnosisAiResponseError);

    // Path traversal
    expect(() =>
      validateUnifiedDiff(
        ["--- a/../outside.ts", "+++ b/../outside.ts", "@@ -1,1 +1,1 @@", "-old", "+new"].join(
          "\n",
        ),
      ),
    ).toThrow(DiagnosisAiResponseError);
  });

  it("rejects patches touching .env, secrets, or workflows unless explicitly targeted", () => {
    expect(isSensitiveFilePath(".env")).toBe(true);
    expect(isSensitiveFilePath(".env.production")).toBe(true);
    expect(isSensitiveFilePath("config/secrets.json")).toBe(true);
    expect(isSensitiveFilePath(".github/workflows/deploy.yml")).toBe(true);
    expect(isSensitiveFilePath("src/billing/invoice.ts")).toBe(false);

    const envDiff = [
      "--- a/.env.production",
      "+++ b/.env.production",
      "@@ -1,1 +1,1 @@",
      "-LOG_LEVEL=info",
      "+LOG_LEVEL=debug",
    ].join("\n");

    try {
      validateUnifiedDiff(envDiff);
      expect.unreachable("Should reject .env.production");
    } catch (error) {
      expect(error).toBeInstanceOf(DiagnosisAiResponseError);
      expect((error as DiagnosisAiResponseError).code).toBe("SENSITIVE_FILE_MODIFICATION");
    }

    const workflowDiff = [
      "--- a/.github/workflows/ci.yml",
      "+++ b/.github/workflows/ci.yml",
      "@@ -1,2 +1,2 @@",
      " name: CI",
      "-on: [push]",
      "+on: [push, pull_request]",
    ].join("\n");

    expect(() => validateUnifiedDiff(workflowDiff)).toThrow(DiagnosisAiResponseError);

    // Allowed when explicitly targeted
    const allowed = validateUnifiedDiff(workflowDiff, {
      allowedSensitivePaths: [".github/workflows/ci.yml"],
    });
    expect(allowed.affectedFiles).toEqual([".github/workflows/ci.yml"]);
  });
});

describe("redactSecrets", () => {
  it("redacts bearer tokens, GitHub tokens, credentialed URLs, and key-value secrets", () => {
    const input = [
      "Authorization: Bearer synthetic_bearer_token_999999999",
      "token=synthetic_query_token_12345",
      "ghp_SyntheticGitHubToken1234567890abcd",
      "https://test-user:synthetic-pass@git.example.test/acme-test/repo.git",
      "api_key=synthetic_api_key_abc123",
    ].join("\n");

    const redacted = redactSecrets(input);
    expect(redacted).not.toContain("synthetic_bearer_token_999999999");
    expect(redacted).not.toContain("synthetic_query_token_12345");
    expect(redacted).not.toContain("ghp_SyntheticGitHubToken1234567890abcd");
    expect(redacted).not.toContain("synthetic-pass");
    expect(redacted).not.toContain("synthetic_api_key_abc123");
    expect(redacted).toContain("[REDACTED]");
  });
});

describe("runTwoPassDiagnosis", () => {
  it("skips Pass 2 when Pass 1 classifies the failure as a transient upstream error", async () => {
    const fakeAi = createFakeWorkersAi([
      {
        isCodeBug: false,
        confidence: "high",
        reasoning:
          "Upstream payment-gateway.example.test returned HTTP 503; no defect in Worker source code.",
        suspectedFiles: [],
      },
    ]);

    const result = await runTwoPassDiagnosis(SYNTHETIC_TRANSIENT_CONTEXT, { ai: fakeAi.port });

    expect(fakeAi.calls).toHaveLength(1);
    expect(result.model).toBe(DEFAULT_WORKERS_AI_MODEL);
    expect(result.pass1.isCodeBug).toBe(false);
    expect(result.pass2).toBeUndefined();
    expect(result.skippedPatchReason).toBeDefined();
  });

  it("runs Pass 2 only after Pass 1 confirms a code bug and returns a validated diff + summary", async () => {
    const fakeAi = createFakeWorkersAi([
      {
        isCodeBug: true,
        confidence: "high",
        reasoning:
          "calculateInvoiceTotal dereferences item.amountCents when item can be undefined.",
        suspectedFiles: ["src/billing/invoice.ts"],
      },
      {
        summary: "Use optional chaining on item.amountCents to handle undefined invoice entries.",
        unifiedDiff: VALID_UNIFIED_DIFF,
        affectedFiles: ["src/billing/invoice.ts"],
      },
    ]);

    const result = await runTwoPassDiagnosis(
      SYNTHETIC_CODE_BUG_CONTEXT,
      { ai: fakeAi.port },
      { model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" },
    );

    expect(fakeAi.calls).toHaveLength(2);
    expect(result.model).toBe("@cf/meta/llama-3.3-70b-instruct-fp8-fast");
    expect(result.pass1.isCodeBug).toBe(true);
    expect(result.pass1.suspectedFiles).toEqual(["src/billing/invoice.ts"]);
    expect(result.skippedPatchReason).toBeUndefined();
    expect(result.pass2).toEqual({
      summary: "Use optional chaining on item.amountCents to handle undefined invoice entries.",
      unifiedDiff: VALID_UNIFIED_DIFF,
      affectedFiles: ["src/billing/invoice.ts"],
    });
  });

  it("handles malformed non-JSON AI responses cleanly in Pass 1 and Pass 2", async () => {
    const malformedPass1 = createFakeWorkersAi(["I think this might be a bug, not sure."]);
    await expect(
      runTwoPassDiagnosis(SYNTHETIC_CODE_BUG_CONTEXT, { ai: malformedPass1.port }),
    ).rejects.toMatchObject({
      name: "DiagnosisAiResponseError",
      code: "INVALID_JSON",
    });
    expect(malformedPass1.calls).toHaveLength(1);

    const malformedPass2 = createFakeWorkersAi([
      {
        isCodeBug: true,
        confidence: "medium",
        reasoning: "Null dereference in invoice calculation.",
        suspectedFiles: ["src/billing/invoice.ts"],
      },
      "{not valid json",
    ]);
    await expect(
      runTwoPassDiagnosis(SYNTHETIC_CODE_BUG_CONTEXT, { ai: malformedPass2.port }),
    ).rejects.toMatchObject({
      name: "DiagnosisAiResponseError",
      code: "INVALID_JSON",
    });
    expect(malformedPass2.calls).toHaveLength(2);
  });

  it("rejects Pass 2 responses with malformed diffs or mismatched affectedFiles", async () => {
    const emptyDiffAi = createFakeWorkersAi([
      {
        isCodeBug: true,
        confidence: "high",
        reasoning: "Bug confirmed.",
        suspectedFiles: ["src/billing/invoice.ts"],
      },
      {
        summary: "No-op diff",
        unifiedDiff: "not a unified diff",
        affectedFiles: ["src/billing/invoice.ts"],
      },
    ]);

    await expect(
      runTwoPassDiagnosis(SYNTHETIC_CODE_BUG_CONTEXT, { ai: emptyDiffAi.port }),
    ).rejects.toMatchObject({
      name: "DiagnosisAiResponseError",
      code: "INVALID_DIFF",
    });

    const mismatchedFilesAi = createFakeWorkersAi([
      {
        isCodeBug: true,
        confidence: "high",
        reasoning: "Bug confirmed.",
        suspectedFiles: ["src/billing/invoice.ts"],
      },
      {
        summary: "Mismatched file list",
        unifiedDiff: VALID_UNIFIED_DIFF,
        affectedFiles: ["src/billing/other.ts"],
      },
    ]);

    await expect(
      runTwoPassDiagnosis(SYNTHETIC_CODE_BUG_CONTEXT, { ai: mismatchedFilesAi.port }),
    ).rejects.toMatchObject({
      name: "DiagnosisAiResponseError",
      code: "INVALID_DIFF",
    });
  });

  it("redacts secrets from prompts and enforces prompt size budgets", async () => {
    const fakeAi = createFakeWorkersAi([
      {
        isCodeBug: false,
        confidence: "low",
        reasoning: "Transient auth retry error.",
        suspectedFiles: [],
      },
    ]);

    const hugeStack = `Error: boom\n${"    at fn (src/a.ts:1:1)\n".repeat(400)}`;
    const noisyContext: DiagnosisContext = {
      ...SYNTHETIC_CODE_BUG_CONTEXT,
      errorMessage:
        "Request failed with Bearer synthetic_secret_token_987654321 and ghp_SyntheticTokenValue1234567890",
      stackTrace: hugeStack,
      fileSnippets: [
        {
          path: "src/billing/invoice.ts",
          content: `const api_key = "synthetic_secret_key_0001";\n${"x".repeat(5000)}`,
        },
      ],
    };

    await runTwoPassDiagnosis(
      noisyContext,
      { ai: fakeAi.port },
      {
        maxPromptChars: 1200,
        maxStackTraceChars: 300,
        maxSnippetChars: 300,
      },
    );

    expect(fakeAi.calls).toHaveLength(1);
    const sentPrompt = fakeAi.calls[0]?.userPrompt ?? "";
    expect(sentPrompt.length).toBeLessThanOrEqual(1200);
    expect(sentPrompt).not.toContain("synthetic_secret_token_987654321");
    expect(sentPrompt).not.toContain("ghp_SyntheticTokenValue1234567890");
    expect(sentPrompt).not.toContain("synthetic_secret_key_0001");
    expect(sentPrompt).toContain("[REDACTED]");
  });
});
