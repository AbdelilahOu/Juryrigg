import { describe, expect, it } from "vite-plus/test";

import {
  createCloudflareEmailAdapter,
  EmailAdapterError,
  type EmailMessageInput,
  type SendEmailBinding,
} from "./email";

const SAMPLE_MESSAGE: EmailMessageInput = {
  from: "alerts@example.test",
  to: "oncall@example.test",
  subject: "[Juryrigg] Approval requested for checkout-worker",
  text: "Approve patch: https://app.example.test/approvals/test-token-123",
  html: '<p>Approve patch: <a href="https://app.example.test/approvals/test-token-123">Review</a></p>',
};

describe("Cloudflare SendEmail adapter", () => {
  it("forwards from, to, subject, text, and html to SendEmail.send()", async () => {
    const sent: EmailMessageInput[] = [];
    const binding: SendEmailBinding = {
      async send(builder) {
        sent.push(builder);
        return { messageId: "msg-test-001" };
      },
    };

    const adapter = createCloudflareEmailAdapter(binding);
    const result = await adapter.send(SAMPLE_MESSAGE);

    expect(result).toBeUndefined();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({
      from: SAMPLE_MESSAGE.from,
      to: SAMPLE_MESSAGE.to,
      subject: SAMPLE_MESSAGE.subject,
      text: SAMPLE_MESSAGE.text,
      html: SAMPLE_MESSAGE.html,
    });
  });

  it("throws EMAIL_UNCONFIGURED when SendEmail binding is undefined or null", async () => {
    const adapterUndefined = createCloudflareEmailAdapter(undefined);
    await expect(adapterUndefined.send(SAMPLE_MESSAGE)).rejects.toMatchObject({
      name: "EmailAdapterError",
      code: "EMAIL_UNCONFIGURED",
    });

    const adapterNull = createCloudflareEmailAdapter(null);
    await expect(adapterNull.send(SAMPLE_MESSAGE)).rejects.toBeInstanceOf(EmailAdapterError);
    await expect(adapterNull.send(SAMPLE_MESSAGE)).rejects.toMatchObject({
      code: "EMAIL_UNCONFIGURED",
    });
  });

  it("wraps upstream SendEmail errors in EmailAdapterError with cause and without leaking message body", async () => {
    const upstreamError = new Error("Destination address is not verified");
    const binding: SendEmailBinding = {
      async send() {
        throw upstreamError;
      },
    };

    const adapter = createCloudflareEmailAdapter(binding);

    let caught: unknown;
    try {
      await adapter.send(SAMPLE_MESSAGE);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(EmailAdapterError);
    const emailError = caught as EmailAdapterError;
    expect(emailError.code).toBe("EMAIL_SEND_FAILED");
    expect(emailError.message).toContain("Destination address is not verified");
    expect(emailError.message).not.toContain("test-token-123");
    expect(emailError.cause).toBe(upstreamError);
  });

  it("wraps non-Error upstream rejections in EmailAdapterError", async () => {
    const binding: SendEmailBinding = {
      async send() {
        throw "service unavailable";
      },
    };

    const adapter = createCloudflareEmailAdapter(binding);

    let caught: unknown;
    try {
      await adapter.send(SAMPLE_MESSAGE);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(EmailAdapterError);
    const emailError = caught as EmailAdapterError;
    expect(emailError.code).toBe("EMAIL_SEND_FAILED");
    expect(emailError.cause).toBe("service unavailable");
  });
});
