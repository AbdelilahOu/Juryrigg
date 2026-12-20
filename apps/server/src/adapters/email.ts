export type EmailAdapterErrorCode = "EMAIL_UNCONFIGURED" | "EMAIL_SEND_FAILED";

export class EmailAdapterError extends Error {
  readonly code: EmailAdapterErrorCode;

  constructor(code: EmailAdapterErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "EmailAdapterError";
    this.code = code;
  }
}

export interface EmailMessageInput {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailSenderPort {
  send(message: EmailMessageInput): Promise<void>;
}

export interface SendEmailBinding {
  send(builder: EmailMessageInput): Promise<unknown>;
}

/**
 * Wraps the Cloudflare Email Service `SendEmail` binding into a minimal,
 * decoupled `{ send({ from, to, subject, text, html }): Promise<void> }` adapter.
 *
 * Keeps the binding optional so tests and offline runs fail with a structured
 * `EmailAdapterError("EMAIL_UNCONFIGURED")` instead of throwing an untyped error.
 * Never logs message contents or approval tokens.
 */
export function createCloudflareEmailAdapter(
  emailBinding: SendEmail | SendEmailBinding | null | undefined,
): EmailSenderPort {
  if (!emailBinding) {
    return {
      async send(): Promise<void> {
        throw new EmailAdapterError(
          "EMAIL_UNCONFIGURED",
          "Cloudflare SendEmail binding (EMAIL) is not configured.",
        );
      },
    };
  }

  const binding = emailBinding as SendEmailBinding;

  return {
    async send(message: EmailMessageInput): Promise<void> {
      try {
        await binding.send({
          from: message.from,
          to: message.to,
          subject: message.subject,
          text: message.text,
          html: message.html,
        });
      } catch (error) {
        if (error instanceof EmailAdapterError) {
          throw error;
        }
        const detail = error instanceof Error && error.message ? `: ${error.message}` : "";
        throw new EmailAdapterError(
          "EMAIL_SEND_FAILED",
          `Cloudflare SendEmail delivery failed${detail}`,
          { cause: error },
        );
      }
    },
  };
}
