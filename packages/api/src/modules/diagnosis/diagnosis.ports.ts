import type { z } from "zod";

export const DEFAULT_WORKERS_AI_MODEL = "@cf/qwen/qwen2.5-coder-32b-instruct";

export type DiagnosisAiErrorCode =
  | "EMPTY_RESPONSE"
  | "INVALID_JSON"
  | "SCHEMA_VALIDATION_FAILED"
  | "INVALID_DIFF"
  | "SENSITIVE_FILE_MODIFICATION";

export class DiagnosisAiResponseError extends Error {
  readonly code: DiagnosisAiErrorCode;

  constructor(code: DiagnosisAiErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "DiagnosisAiResponseError";
    this.code = code;
  }
}

export interface WorkersAiChatCompletionInput {
  model: string;
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
  temperature?: number;
}

export interface WorkersAiStructuredPromptInput<
  TSchema extends z.ZodType,
> extends WorkersAiChatCompletionInput {
  schema: TSchema;
}

/**
 * Injectable port for Cloudflare Workers AI inference (ADR-007).
 * Allows offline local development and unit tests without Cloudflare auth.
 */
export interface WorkersAiPort {
  runStructuredPrompt<TSchema extends z.ZodType>(
    input: WorkersAiStructuredPromptInput<TSchema>,
  ): Promise<z.infer<TSchema>>;
}

function extractJsonCandidate(rawText: string): string {
  const trimmed = rawText.trim();

  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fencedMatch?.[1] !== undefined) {
    return fencedMatch[1].trim();
  }

  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    return trimmed;
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }

  return trimmed;
}

/**
 * Extracts a JSON payload from raw model text (including optional markdown fences)
 * and validates it strictly against the supplied Zod schema.
 */
export function extractAndValidateJson<TSchema extends z.ZodType>(
  rawText: string,
  schema: TSchema,
): z.infer<TSchema> {
  if (rawText.trim().length === 0) {
    throw new DiagnosisAiResponseError("EMPTY_RESPONSE", "Workers AI returned an empty response.");
  }

  const candidate = extractJsonCandidate(rawText);

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch (error) {
    throw new DiagnosisAiResponseError(
      "INVALID_JSON",
      "Workers AI returned malformed or non-JSON output.",
      { cause: error },
    );
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
      .join("; ");
    throw new DiagnosisAiResponseError(
      "SCHEMA_VALIDATION_FAILED",
      `Workers AI JSON output failed schema validation: ${details}`,
      { cause: result.error },
    );
  }

  return result.data;
}

/**
 * Wraps a raw chat-completion function into a `WorkersAiPort` with JSON extraction
 * and strict Zod validation.
 */
export function createWorkersAiPortFromChat(
  runChatCompletion: (input: WorkersAiChatCompletionInput) => Promise<string>,
): WorkersAiPort {
  return {
    async runStructuredPrompt<TSchema extends z.ZodType>(
      input: WorkersAiStructuredPromptInput<TSchema>,
    ): Promise<z.infer<TSchema>> {
      const rawText = await runChatCompletion({
        model: input.model,
        systemPrompt: input.systemPrompt,
        userPrompt: input.userPrompt,
        maxTokens: input.maxTokens,
        temperature: input.temperature,
      });

      return extractAndValidateJson(rawText, input.schema);
    },
  };
}

export type FakeWorkersAiScriptedEntry =
  | string
  | Record<string, unknown>
  | Error
  | ((
      input: WorkersAiChatCompletionInput,
      callIndex: number,
    ) => string | Record<string, unknown> | Promise<string | Record<string, unknown>>);

export interface FakeWorkersAiOptions {
  responses?: readonly FakeWorkersAiScriptedEntry[];
  handler?: (
    input: WorkersAiChatCompletionInput,
    callIndex: number,
  ) => string | Record<string, unknown> | Promise<string | Record<string, unknown>>;
}

export interface FakeWorkersAi {
  port: WorkersAiPort;
  readonly calls: readonly WorkersAiChatCompletionInput[];
  reset(): void;
}

/**
 * In-memory fake `WorkersAiPort` for offline development and unit tests.
 * Runs all responses through the same JSON extraction and strict Zod validation
 * path used in production.
 */
export function createFakeWorkersAi(
  options: FakeWorkersAiOptions | readonly FakeWorkersAiScriptedEntry[],
): FakeWorkersAi {
  const config: FakeWorkersAiOptions = Array.isArray(options)
    ? { responses: options }
    : (options as FakeWorkersAiOptions);

  const calls: WorkersAiChatCompletionInput[] = [];
  let callIndex = 0;

  const port = createWorkersAiPortFromChat(async (input) => {
    const currentIndex = callIndex++;
    calls.push({ ...input });

    if (config.handler) {
      const handled = await config.handler(input, currentIndex);
      return typeof handled === "string" ? handled : JSON.stringify(handled);
    }

    const scripted = config.responses?.[currentIndex];
    if (scripted === undefined) {
      throw new DiagnosisAiResponseError(
        "EMPTY_RESPONSE",
        `Fake Workers AI has no scripted response for call #${currentIndex + 1}.`,
      );
    }

    if (scripted instanceof Error) {
      throw scripted;
    }

    if (typeof scripted === "function") {
      const resolved = await scripted(input, currentIndex);
      return typeof resolved === "string" ? resolved : JSON.stringify(resolved);
    }

    return typeof scripted === "string" ? scripted : JSON.stringify(scripted);
  });

  return {
    port,
    get calls() {
      return calls;
    },
    reset() {
      calls.length = 0;
      callIndex = 0;
    },
  };
}
