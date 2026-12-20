import {
  createWorkersAiPortFromChat,
  DiagnosisAiResponseError,
  type WorkersAiChatCompletionInput,
  type WorkersAiPort,
} from "@Juryrigg/api/modules/diagnosis/index";

export type WorkersAiAdapterErrorCode = "WORKERS_AI_UNCONFIGURED";

export class WorkersAiAdapterError extends Error {
  readonly code: WorkersAiAdapterErrorCode;

  constructor(code: WorkersAiAdapterErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "WorkersAiAdapterError";
    this.code = code;
  }
}

export interface WorkersAiRunBinding {
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
}

function extractWorkersAiText(output: unknown): string {
  if (typeof output === "string") {
    return output;
  }

  if (typeof output === "object" && output !== null) {
    if ("response" in output && typeof (output as { response?: unknown }).response === "string") {
      return (output as { response: string }).response;
    }

    if ("choices" in output && Array.isArray((output as { choices?: unknown }).choices)) {
      const firstChoice = (output as { choices: unknown[] }).choices[0];
      if (typeof firstChoice === "object" && firstChoice !== null && "message" in firstChoice) {
        const message = (firstChoice as { message?: unknown }).message;
        if (
          typeof message === "object" &&
          message !== null &&
          "content" in message &&
          typeof (message as { content?: unknown }).content === "string"
        ) {
          return (message as { content: string }).content;
        }
      }
    }
  }

  throw new DiagnosisAiResponseError(
    "EMPTY_RESPONSE",
    "Workers AI binding returned an unrecognized or empty response payload.",
  );
}

/**
 * Wraps the Cloudflare Workers `AI` binding (when present) into `WorkersAiPort`.
 * Keeps the binding optional so offline `alchemy dev` and CI continue working
 * cleanly without Cloudflare auth (ADR-007).
 */
export function createWorkersAiAdapter(
  binding: Ai | WorkersAiRunBinding | null | undefined,
): WorkersAiPort {
  if (!binding) {
    return {
      async runStructuredPrompt() {
        throw new WorkersAiAdapterError(
          "WORKERS_AI_UNCONFIGURED",
          "Cloudflare Workers AI binding (AI) is not configured.",
        );
      },
    };
  }

  const runner = binding as WorkersAiRunBinding;

  return createWorkersAiPortFromChat(async (input: WorkersAiChatCompletionInput) => {
    const payload: Record<string, unknown> = {
      messages: [
        { role: "system", content: input.systemPrompt },
        { role: "user", content: input.userPrompt },
      ],
    };

    if (input.maxTokens !== undefined) {
      payload.max_tokens = input.maxTokens;
    }
    if (input.temperature !== undefined) {
      payload.temperature = input.temperature;
    }

    const result = await runner.run(input.model, payload);
    return extractWorkersAiText(result);
  });
}
