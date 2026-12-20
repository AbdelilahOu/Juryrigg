import type { IncidentSource } from "@Juryrigg/db/schema/incidents";
import { z } from "zod";

import type { WorkersAiRunBinding } from "./ai";

export const CLEF_MODEL_ID = "@cf/cloudflare/clef-2" as const;
export const CLEF_REQUEST_MODEL = "clef-2" as const;
export const DEFAULT_PATCHABLE_THRESHOLD = 0.5;

export const clefErrorCategories = [
  "code_bug",
  "setup_or_config",
  "transient_external",
  "not_actionable",
] as const;
export type ClefErrorCategory = (typeof clefErrorCategories)[number];

export const clefSeverityLevels = ["Low", "Medium", "High", "Critical"] as const;
export type ClefSeverityLevel = (typeof clefSeverityLevels)[number];

const MAX_ERROR_MESSAGE_CHARS = 4_000;
const MAX_STACK_TRACE_CHARS = 12_000;

export type ClefAdapterErrorCode = "CLEF_AI_UNCONFIGURED" | "CLEF_INVALID_RESPONSE";

export class ClefAdapterError extends Error {
  readonly code: ClefAdapterErrorCode;

  constructor(code: ClefAdapterErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ClefAdapterError";
    this.code = code;
  }
}

export interface ClefTriageInput {
  title: string;
  errorMessage: string;
  stackTrace: string | null;
  source: IncidentSource;
  serviceName: string;
  prNumber?: number | null;
  hasRepo?: boolean;
}

export interface ClefTriageResult {
  model: string;
  errorCategory: ClefErrorCategory;
  categoryProbabilities: Record<ClefErrorCategory, number>;
  categoryConfidence: number;
  isPatchableInCode: number;
  severityScore: number;
  severityLevel: ClefSeverityLevel;
  severityConfidence: number;
}

export interface ClefTriagePort {
  triageIncident(input: ClefTriageInput): Promise<ClefTriageResult>;
}

const probabilitySchema = z.number().min(0).max(1);

const clefCategoryProbabilitiesSchema = z.strictObject({
  code_bug: probabilitySchema,
  setup_or_config: probabilitySchema,
  transient_external: probabilitySchema,
  not_actionable: probabilitySchema,
});

const clefSeverityProbabilitiesSchema = z.strictObject({
  "0": probabilitySchema,
  "1": probabilitySchema,
  "2": probabilitySchema,
  "3": probabilitySchema,
});

export const clefTriageResponseSchema = z.strictObject({
  model: z.string().min(1).optional(),
  answers: z.strictObject({
    error_category: z.strictObject({
      type: z.literal("choice"),
      choice: z.enum(clefErrorCategories),
      probabilities: clefCategoryProbabilitiesSchema,
      confidence: probabilitySchema,
    }),
    is_patchable_in_code: z.strictObject({
      type: z.literal("noul"),
      noul: probabilitySchema,
    }),
    severity: z.strictObject({
      type: z.literal("score"),
      score: z.number().min(0).max(3),
      probabilities: clefSeverityProbabilitiesSchema,
      confidence: probabilitySchema,
    }),
  }),
  usage: z
    .strictObject({
      input_tokens: z.number().int().nonnegative(),
      output_tokens: z.number().int().nonnegative(),
    })
    .optional(),
});

export type ClefTriageRawResponse = z.infer<typeof clefTriageResponseSchema>;

export interface ClefTriageRequest {
  model: typeof CLEF_REQUEST_MODEL;
  state: string;
  questions: {
    error_category: {
      type: "choice";
      instructions: string;
      criteria: Record<ClefErrorCategory, string>;
    };
    is_patchable_in_code: {
      type: "noul";
      instructions: string;
    };
    severity: {
      type: "score";
      instructions: string;
      criteria: readonly ClefSeverityLevel[];
    };
  };
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }
  return `${text.slice(0, maxChars)}\n...[truncated]`;
}

export function buildClefTriageState(input: ClefTriageInput): string {
  const lines = [
    `Service: ${input.serviceName}`,
    `Source: ${input.source}`,
    `Title: ${input.title}`,
  ];

  if (input.prNumber !== undefined && input.prNumber !== null) {
    lines.push(`Pull Request: #${input.prNumber}`);
  }
  if (input.hasRepo !== undefined) {
    lines.push(`Linked Repository: ${input.hasRepo ? "yes" : "no"}`);
  }

  lines.push(`Error Message:\n${truncateText(input.errorMessage, MAX_ERROR_MESSAGE_CHARS)}`);

  if (input.stackTrace && input.stackTrace.trim().length > 0) {
    lines.push(`Stack Trace:\n${truncateText(input.stackTrace, MAX_STACK_TRACE_CHARS)}`);
  }

  return lines.join("\n\n");
}

export function buildClefTriageRequest(input: ClefTriageInput): ClefTriageRequest {
  return {
    model: CLEF_REQUEST_MODEL,
    state: buildClefTriageState(input),
    questions: {
      error_category: {
        type: "choice",
        instructions: "Classify the primary root cause category of this production or CI incident.",
        criteria: {
          code_bug:
            "A deterministic defect in application source code (e.g., null dereference, type mismatch, logic bug, unhandled edge case, broken import).",
          setup_or_config:
            "A missing or invalid environment variable, secret, binding, permission, deployment setting, or infrastructure configuration issue.",
          transient_external:
            "A temporary upstream outage, network timeout, DNS/TLS blip, rate limit, or third-party service failure outside the application's code.",
          not_actionable:
            "Expected client error (4xx abuse/scanner), benign warning, incomplete noise, or unactionable log entry requiring no code change.",
        },
      },
      is_patchable_in_code: {
        type: "noul",
        instructions:
          "Can a minimal, safe source-code patch in the application repository realistically fix this incident?",
      },
      severity: {
        type: "score",
        instructions: "Rate the operational severity and user impact of this incident.",
        criteria: clefSeverityLevels,
      },
    },
  };
}

export function mapSeverityScoreToLevel(score: number): ClefSeverityLevel {
  const clampedIndex = Math.min(clefSeverityLevels.length - 1, Math.max(0, Math.round(score)));
  return clefSeverityLevels[clampedIndex] ?? "Low";
}

export function parseClefTriageResponse(raw: unknown): ClefTriageResult {
  const parsed = clefTriageResponseSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
      .join("; ");
    throw new ClefAdapterError(
      "CLEF_INVALID_RESPONSE",
      `Clef 2 returned an invalid response payload: ${details}`,
    );
  }

  const { answers, model } = parsed.data;

  return {
    model: model ?? CLEF_MODEL_ID,
    errorCategory: answers.error_category.choice,
    categoryProbabilities: { ...answers.error_category.probabilities },
    categoryConfidence: answers.error_category.confidence,
    isPatchableInCode: answers.is_patchable_in_code.noul,
    severityScore: answers.severity.score,
    severityLevel: mapSeverityScoreToLevel(answers.severity.score),
    severityConfidence: answers.severity.confidence,
  };
}

/**
 * Wraps the Cloudflare Workers `AI` binding to invoke `@cf/cloudflare/clef-2`
 * as a fast Pass 0 triage gate (ADR-009).
 */
export function createCloudflareClefTriageAdapter(
  aiBinding: Ai | WorkersAiRunBinding | null | undefined,
): ClefTriagePort {
  if (!aiBinding) {
    return {
      async triageIncident(): Promise<ClefTriageResult> {
        throw new ClefAdapterError(
          "CLEF_AI_UNCONFIGURED",
          "Cloudflare Workers AI binding (AI) is not configured for Clef 2 triage.",
        );
      },
    };
  }

  const runner = aiBinding as WorkersAiRunBinding;

  return {
    async triageIncident(input: ClefTriageInput): Promise<ClefTriageResult> {
      const request = buildClefTriageRequest(input);
      const raw = await runner.run(CLEF_MODEL_ID, request as unknown as Record<string, unknown>);
      return parseClefTriageResponse(raw);
    },
  };
}

export type InMemoryClefTriageOverride = Partial<ClefTriageResult>;

export type InMemoryClefTriageResolver =
  | InMemoryClefTriageOverride
  | ((input: ClefTriageInput) => InMemoryClefTriageOverride | Promise<InMemoryClefTriageOverride>);

export interface InMemoryClefTriageFake extends ClefTriagePort {
  readonly calls: ClefTriageInput[];
}

function buildDefaultCategoryProbabilities(
  category: ClefErrorCategory,
): Record<ClefErrorCategory, number> {
  const probabilities: Record<ClefErrorCategory, number> = {
    code_bug: 0.03,
    setup_or_config: 0.03,
    transient_external: 0.03,
    not_actionable: 0.03,
  };
  probabilities[category] = 0.91;
  return probabilities;
}

/**
 * Deterministic in-memory fake for `ClefTriagePort` used in unit tests and
 * offline local development (ADR-007, ADR-009).
 */
export function createInMemoryClefTriageFake(
  resolver: InMemoryClefTriageResolver = {},
): InMemoryClefTriageFake {
  const calls: ClefTriageInput[] = [];

  return {
    calls,
    async triageIncident(input: ClefTriageInput): Promise<ClefTriageResult> {
      calls.push(input);

      const override = typeof resolver === "function" ? await resolver(input) : resolver;
      const errorCategory = override.errorCategory ?? "code_bug";
      const severityScore = override.severityScore ?? 2;

      return {
        model: override.model ?? CLEF_MODEL_ID,
        errorCategory,
        categoryProbabilities:
          override.categoryProbabilities ?? buildDefaultCategoryProbabilities(errorCategory),
        categoryConfidence: override.categoryConfidence ?? 0.9,
        isPatchableInCode:
          override.isPatchableInCode ?? (errorCategory === "code_bug" ? 0.85 : 0.1),
        severityScore,
        severityLevel: override.severityLevel ?? mapSeverityScoreToLevel(severityScore),
        severityConfidence: override.severityConfidence ?? 0.85,
      };
    },
  };
}
