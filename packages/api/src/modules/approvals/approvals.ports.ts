import { approvalEmailMessageSchema, type ApprovalEmailMessage } from "./approvals.schemas";

/**
 * Injectable port for delivering human-in-the-loop approval emails
 * (backed by Cloudflare Email Service `env.EMAIL.send(...)` per ADR-010).
 */
export interface ApprovalEmailPort {
  send(message: ApprovalEmailMessage): Promise<void>;
}

export interface InMemoryApprovalEmailPortOptions {
  failWith?: Error;
}

export interface InMemoryApprovalEmailPort extends ApprovalEmailPort {
  readonly sent: readonly ApprovalEmailMessage[];
  clear(): void;
}

/**
 * In-memory fake implementation of `ApprovalEmailPort` for unit tests and
 * offline local development. Validates outgoing messages strictly against
 * `approvalEmailMessageSchema`.
 */
export function createInMemoryApprovalEmailPort(
  options: InMemoryApprovalEmailPortOptions = {},
): InMemoryApprovalEmailPort {
  const sent: ApprovalEmailMessage[] = [];

  return {
    get sent() {
      return sent;
    },
    async send(message: ApprovalEmailMessage): Promise<void> {
      const validated = approvalEmailMessageSchema.parse(message);
      if (options.failWith) {
        throw options.failWith;
      }
      sent.push({ ...validated });
    },
    clear(): void {
      sent.length = 0;
    },
  };
}
