import { describe, expect, it } from "vite-plus/test";

import type { WorkersAiRunBinding } from "./ai";
import {
  buildClefTriageRequest,
  CLEF_MODEL_ID,
  CLEF_REQUEST_MODEL,
  ClefAdapterError,
  clefErrorCategories,
  clefSeverityLevels,
  createCloudflareClefTriageAdapter,
  createInMemoryClefTriageFake,
  mapSeverityScoreToLevel,
  parseClefTriageResponse,
  type ClefTriageInput,
} from "./clef";

const SAMPLE_INPUT: ClefTriageInput = {
  title: "TypeError in checkout-worker",
  errorMessage: "Cannot read properties of undefined (reading 'total')",
  stackTrace:
    "TypeError: Cannot read properties of undefined (reading 'total')\n    at calculateTotal (src/checkout.ts:2:16)",
  source: "cloudflare_logpush",
  serviceName: "checkout-worker",
  prNumber: null,
  hasRepo: true,
};

function makeValidRawResponse(overrides?: {
  choice?: "code_bug" | "setup_or_config" | "transient_external" | "not_actionable";
  noul?: number;
  score?: number;
}) {
  const choice = overrides?.choice ?? "code_bug";
  return {
    model: CLEF_MODEL_ID,
    answers: {
      error_category: {
        type: "choice" as const,
        choice,
        probabilities: {
          code_bug: choice === "code_bug" ? 0.91 : 0.03,
          setup_or_config: choice === "setup_or_config" ? 0.91 : 0.03,
          transient_external: choice === "transient_external" ? 0.91 : 0.03,
          not_actionable: choice === "not_actionable" ? 0.91 : 0.03,
        },
        confidence: 0.89,
      },
      is_patchable_in_code: {
        type: "noul" as const,
        noul: overrides?.noul ?? 0.86,
      },
      severity: {
        type: "score" as const,
        score: overrides?.score ?? 2.4,
        probabilities: {
          "0": 0.05,
          "1": 0.1,
          "2": 0.25,
          "3": 0.6,
        },
        confidence: 0.78,
      },
    },
    usage: {
      input_tokens: 128,
      output_tokens: 0,
    },
  };
}

describe("Clef 2 triage adapter", () => {
  it("builds a typed Clef 2 request with choice, noul, and score questions", () => {
    const request = buildClefTriageRequest(SAMPLE_INPUT);

    expect(request.model).toBe(CLEF_REQUEST_MODEL);
    expect(request.state).toContain("Service: checkout-worker");
    expect(request.state).toContain("Source: cloudflare_logpush");
    expect(request.state).toContain("Cannot read properties of undefined");
    expect(request.state).toContain("src/checkout.ts:2:16");

    expect(request.questions.error_category.type).toBe("choice");
    expect(Object.keys(request.questions.error_category.criteria)).toEqual([
      ...clefErrorCategories,
    ]);
    expect(request.questions.is_patchable_in_code.type).toBe("noul");
    expect(request.questions.severity.type).toBe("score");
    expect(request.questions.severity.criteria).toEqual(clefSeverityLevels);
  });

  it("invokes @cf/cloudflare/clef-2 and parses choice, noul, and score answers", async () => {
    const calls: Array<{ model: string; inputs: Record<string, unknown> }> = [];
    const binding: WorkersAiRunBinding = {
      async run(model, inputs) {
        calls.push({ model, inputs });
        return makeValidRawResponse({ choice: "code_bug", noul: 0.88, score: 2.7 });
      },
    };

    const adapter = createCloudflareClefTriageAdapter(binding);
    const result = await adapter.triageIncident(SAMPLE_INPUT);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.model).toBe(CLEF_MODEL_ID);
    expect(calls[0]?.inputs.model).toBe("clef-2");
    expect(typeof calls[0]?.inputs.state).toBe("string");

    expect(result).toEqual({
      model: CLEF_MODEL_ID,
      errorCategory: "code_bug",
      categoryProbabilities: {
        code_bug: 0.91,
        setup_or_config: 0.03,
        transient_external: 0.03,
        not_actionable: 0.03,
      },
      categoryConfidence: 0.89,
      isPatchableInCode: 0.88,
      severityScore: 2.7,
      severityLevel: "Critical",
      severityConfidence: 0.78,
    });
  });

  it("throws CLEF_AI_UNCONFIGURED when AI binding is absent", async () => {
    const adapter = createCloudflareClefTriageAdapter(undefined);

    await expect(adapter.triageIncident(SAMPLE_INPUT)).rejects.toMatchObject({
      name: "ClefAdapterError",
      code: "CLEF_AI_UNCONFIGURED",
    });
  });

  it("rejects malformed or out-of-range Clef 2 responses", () => {
    expect(() => parseClefTriageResponse(null)).toThrowError(ClefAdapterError);
    expect(() => parseClefTriageResponse({ answers: {} })).toThrowError(ClefAdapterError);

    const badCategory = makeValidRawResponse();
    (badCategory.answers.error_category as { choice: string }).choice = "unknown_bucket";
    expect(() => parseClefTriageResponse(badCategory)).toThrowError(ClefAdapterError);

    const outOfRangeNoul = makeValidRawResponse({ noul: 1.5 });
    expect(() => parseClefTriageResponse(outOfRangeNoul)).toThrowError(ClefAdapterError);

    const outOfRangeScore = makeValidRawResponse({ score: 4.2 });
    expect(() => parseClefTriageResponse(outOfRangeScore)).toThrowError(ClefAdapterError);
  });

  it("accepts Clef 2 responses with extra metadata keys such as answers.severity.legend", () => {
    const base = makeValidRawResponse({ choice: "code_bug", noul: 0.88, score: 2.4 });
    const withExtras = {
      ...base,
      request_id: "req-test-123",
      answers: {
        ...base.answers,
        extra_question: { type: "noul", noul: 0.5 },
        error_category: {
          ...base.answers.error_category,
          probabilities: {
            ...base.answers.error_category.probabilities,
            other: 0.0,
          },
          metadata: { latency_ms: 12 },
        },
        is_patchable_in_code: {
          ...base.answers.is_patchable_in_code,
          confidence: 0.9,
        },
        severity: {
          ...base.answers.severity,
          legend: {
            "0": "Low",
            "1": "Medium",
            "2": "High",
            "3": "Critical",
          },
          probabilities: {
            ...base.answers.severity.probabilities,
            extra_bucket: 0.0,
          },
        },
      },
      usage: {
        ...base.usage,
        total_tokens: 128,
      },
    };

    const result = parseClefTriageResponse(withExtras);
    expect(result).toEqual({
      model: CLEF_MODEL_ID,
      errorCategory: "code_bug",
      categoryProbabilities: {
        code_bug: 0.91,
        setup_or_config: 0.03,
        transient_external: 0.03,
        not_actionable: 0.03,
      },
      categoryConfidence: 0.89,
      isPatchableInCode: 0.88,
      severityScore: 2.4,
      severityLevel: "High",
      severityConfidence: 0.78,
    });
  });

  it("maps severity scores onto the ordered Low..Critical rubric", () => {
    expect(mapSeverityScoreToLevel(0.1)).toBe("Low");
    expect(mapSeverityScoreToLevel(1.2)).toBe("Medium");
    expect(mapSeverityScoreToLevel(2.1)).toBe("High");
    expect(mapSeverityScoreToLevel(2.8)).toBe("Critical");
  });

  it("provides a deterministic in-memory fake that records calls", async () => {
    const fake = createInMemoryClefTriageFake((input) => ({
      errorCategory: input.errorMessage.includes("API_KEY") ? "setup_or_config" : "code_bug",
      isPatchableInCode: input.errorMessage.includes("API_KEY") ? 0.08 : 0.92,
      severityScore: 1.9,
    }));

    const first = await fake.triageIncident({
      ...SAMPLE_INPUT,
      errorMessage: "Missing required secret STRIPE_API_KEY",
    });
    const second = await fake.triageIncident(SAMPLE_INPUT);

    expect(fake.calls).toHaveLength(2);
    expect(first.errorCategory).toBe("setup_or_config");
    expect(first.isPatchableInCode).toBe(0.08);
    expect(first.severityLevel).toBe("High");
    expect(second.errorCategory).toBe("code_bug");
    expect(second.isPatchableInCode).toBe(0.92);
  });
});
