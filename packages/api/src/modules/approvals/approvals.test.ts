import { describe, expect, it } from "vite-plus/test";

import {
  APPROVAL_NONCE_KV_PREFIX,
  approvalEmailContextSchema,
  approvalEmailMessageSchema,
  approvalTokenPayloadSchema,
  buildApprovalEmail,
  buildApprovalNonceKey,
  consumeApprovalNonce,
  createApprovalNonce,
  createInMemoryApprovalEmailPort,
  createInMemoryApprovalNonceStore,
  escapeHtml,
  signApprovalToken,
  truncateDiffPreview,
  verifyApprovalToken,
  type ApprovalEmailContext,
  type ApprovalTokenPayload,
} from "./index";

const TEST_SECRET = "test-hmac-secret-do-not-use-in-production-32bytes";
const BASE_NOW_MS = Date.parse("2026-12-20T12:00:00.000Z");
const BASE_NOW_SEC = Math.floor(BASE_NOW_MS / 1000);

function makeTokenPayload(overrides: Partial<ApprovalTokenPayload> = {}): ApprovalTokenPayload {
  return {
    incidentId: "inc_test_001",
    diagnosisId: "diag_test_001",
    workflowInstanceId: "wf_test_001",
    action: "approve",
    nonce: "nonce_test_abcdef123456",
    exp: BASE_NOW_SEC + 900,
    ...overrides,
  };
}

function makeEmailContext(overrides: Partial<ApprovalEmailContext> = {}): ApprovalEmailContext {
  return {
    incidentId: "inc_test_001",
    incidentTitle: "TypeError in checkout handler",
    incidentSummary: "Unhandled TypeError: Cannot read properties of undefined (reading 'amount').",
    serviceName: "checkout-worker",
    repoName: "acme/checkout-service",
    ref: "refs/heads/main",
    prNumber: 42,
    commitSha: "a1b2c3d4e5f67890",
    severity: "High",
    confidence: 0.92,
    diagnosisSummary:
      "Guard against missing cart totals before formatting the invoice amount in checkout.ts.",
    unifiedDiff: [
      "--- a/src/checkout.ts",
      "+++ b/src/checkout.ts",
      "@@ -10,3 +10,6 @@ export function formatTotal(cart?: { amount?: number }) {",
      "-  return cart.amount.toFixed(2);",
      "+  if (!cart || typeof cart.amount !== 'number') {",
      "+    return '0.00';",
      "+  }",
      "+  return cart.amount.toFixed(2);",
      " }",
    ].join("\n"),
    approveUrl: "https://approvals.example.test/approvals/signed-approve-token",
    rejectUrl: "https://approvals.example.test/approvals/signed-reject-token",
    expiresAt: "2026-12-20T12:15:00.000Z",
    ...overrides,
  };
}

async function signRawPayloadForTest(rawPayloadObj: Record<string, unknown>, secret: string) {
  const encoder = new TextEncoder();
  const payloadBytes = encoder.encode(JSON.stringify(rawPayloadObj));
  let binary = "";
  for (const byte of payloadBytes) {
    binary += String.fromCharCode(byte);
  }
  const encodedPayload = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBytes = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, encoder.encode(encodedPayload)),
  );
  let sigBinary = "";
  for (const byte of sigBytes) {
    sigBinary += String.fromCharCode(byte);
  }
  const encodedSig = btoa(sigBinary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  return `${encodedPayload}.${encodedSig}`;
}

describe("approvals.schemas", () => {
  it("rejects unknown fields on strict schemas", () => {
    const tokenResult = approvalTokenPayloadSchema.safeParse({
      ...makeTokenPayload(),
      extraField: "unexpected",
    });
    expect(tokenResult.success).toBe(false);

    const contextResult = approvalEmailContextSchema.safeParse({
      ...makeEmailContext(),
      unexpectedFlag: true,
    });
    expect(contextResult.success).toBe(false);

    const messageResult = approvalEmailMessageSchema.safeParse({
      from: "alerts@example.test",
      to: "oncall@example.test",
      subject: "Test",
      text: "Hello",
      html: "<p>Hello</p>",
      bcc: "shadow@example.test",
    });
    expect(messageResult.success).toBe(false);
  });

  it("rejects non-http(s) approval URLs and header injection in email fields", () => {
    expect(
      approvalEmailContextSchema.safeParse(makeEmailContext({ approveUrl: "javascript:alert(1)" }))
        .success,
    ).toBe(false);

    expect(
      approvalEmailMessageSchema.safeParse({
        from: "alerts@example.test",
        to: "oncall@example.test",
        subject: "Subject\r\nBcc: attacker@example.test",
        text: "body",
        html: "<p>body</p>",
      }).success,
    ).toBe(false);
  });
});

describe("approvals.tokens", () => {
  it("signs and verifies approve and reject tokens", async () => {
    const approvePayload = makeTokenPayload({ action: "approve" });
    const rejectPayload = makeTokenPayload({ action: "reject", nonce: "nonce_reject_98765432" });

    const approveToken = await signApprovalToken(approvePayload, TEST_SECRET);
    const rejectToken = await signApprovalToken(rejectPayload, TEST_SECRET);

    expect(approveToken).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(rejectToken).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);

    const verifiedApprove = await verifyApprovalToken(approveToken, TEST_SECRET, BASE_NOW_MS);
    expect(verifiedApprove).toEqual({ ok: true, payload: approvePayload });

    const verifiedReject = await verifyApprovalToken(rejectToken, TEST_SECRET, BASE_NOW_MS);
    expect(verifiedReject).toEqual({ ok: true, payload: rejectPayload });
  });

  it("rejects tampered payload or tampered signature", async () => {
    const token = await signApprovalToken(makeTokenPayload(), TEST_SECRET);
    const [encodedPayload, encodedSignature] = token.split(".");
    expect(encodedPayload).toBeDefined();
    expect(encodedSignature).toBeDefined();

    // Flip a character in the payload segment
    const firstPayloadChar = encodedPayload![0] === "A" ? "B" : "A";
    const tamperedPayloadToken = `${firstPayloadChar}${encodedPayload!.slice(1)}.${encodedSignature}`;
    const payloadResult = await verifyApprovalToken(tamperedPayloadToken, TEST_SECRET, BASE_NOW_MS);
    expect(payloadResult.ok).toBe(false);
    if (!payloadResult.ok) {
      expect(payloadResult.code).toBe("INVALID_SIGNATURE");
    }

    // Flip a character in the signature segment
    const firstSigChar = encodedSignature![0] === "A" ? "B" : "A";
    const tamperedSigToken = `${encodedPayload}.${firstSigChar}${encodedSignature!.slice(1)}`;
    const sigResult = await verifyApprovalToken(tamperedSigToken, TEST_SECRET, BASE_NOW_MS);
    expect(sigResult.ok).toBe(false);
    if (!sigResult.ok) {
      expect(sigResult.code).toBe("INVALID_SIGNATURE");
    }

    // Truncated signature
    const shortSigToken = `${encodedPayload}.${encodedSignature!.slice(0, 10)}`;
    const shortSigResult = await verifyApprovalToken(shortSigToken, TEST_SECRET, BASE_NOW_MS);
    expect(shortSigResult.ok).toBe(false);
    if (!shortSigResult.ok) {
      expect(shortSigResult.code).toBe("INVALID_SIGNATURE");
    }
  });

  it("rejects tokens verified with the wrong secret", async () => {
    const token = await signApprovalToken(makeTokenPayload(), TEST_SECRET);
    const result = await verifyApprovalToken(token, "wrong-secret-value-12345", BASE_NOW_MS);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("INVALID_SIGNATURE");
    }
  });

  it("rejects expired tokens including exact boundary exp === nowSeconds", async () => {
    const payload = makeTokenPayload({ exp: BASE_NOW_SEC + 60 });
    const token = await signApprovalToken(payload, TEST_SECRET);

    // 1 second before expiry -> valid
    const justBefore = await verifyApprovalToken(token, TEST_SECRET, (payload.exp - 1) * 1000);
    expect(justBefore.ok).toBe(true);

    // Exact expiry second -> expired
    const atExpiry = await verifyApprovalToken(token, TEST_SECRET, payload.exp * 1000);
    expect(atExpiry.ok).toBe(false);
    if (!atExpiry.ok) {
      expect(atExpiry.code).toBe("EXPIRED_TOKEN");
    }

    // Past expiry -> expired
    const afterExpiry = await verifyApprovalToken(token, TEST_SECRET, (payload.exp + 300) * 1000);
    expect(afterExpiry.ok).toBe(false);
    if (!afterExpiry.ok) {
      expect(afterExpiry.code).toBe("EXPIRED_TOKEN");
    }
  });

  it("rejects malformed tokens, empty secrets, and invalid signed payloads", async () => {
    await expect(signApprovalToken(makeTokenPayload(), "")).rejects.toThrow(/non-empty/);

    const emptySecretResult = await verifyApprovalToken("abc.def", "", BASE_NOW_MS);
    expect(emptySecretResult.ok).toBe(false);
    if (!emptySecretResult.ok) {
      expect(emptySecretResult.code).toBe("INVALID_SECRET");
    }

    for (const badToken of ["", "no-dot-here", "a.b.c", "bad+chars.sig", "payload.sig="]) {
      const res = await verifyApprovalToken(badToken, TEST_SECRET, BASE_NOW_MS);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe("MALFORMED_TOKEN");
      }
    }

    // Valid signature over a payload that fails strict Zod validation
    const invalidPayloadToken = await signRawPayloadForTest(
      {
        ...makeTokenPayload(),
        action: "merge_to_main",
      },
      TEST_SECRET,
    );
    const invalidPayloadResult = await verifyApprovalToken(
      invalidPayloadToken,
      TEST_SECRET,
      BASE_NOW_MS,
    );
    expect(invalidPayloadResult.ok).toBe(false);
    if (!invalidPayloadResult.ok) {
      expect(invalidPayloadResult.code).toBe("INVALID_PAYLOAD");
    }
  });

  it("generates unique URL-safe nonces", () => {
    const a = createApprovalNonce();
    const b = createApprovalNonce();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(() => createApprovalNonce(4)).toThrow(RangeError);
  });

  it("enforces single-use nonce consumption and TTL expiration", async () => {
    let fakeNow = BASE_NOW_MS;
    const store = createInMemoryApprovalNonceStore(() => fakeNow);

    const nonce = "nonce_single_use_001";
    expect(buildApprovalNonceKey(nonce)).toBe(`${APPROVAL_NONCE_KV_PREFIX}${nonce}`);

    // First use succeeds
    expect(await consumeApprovalNonce(nonce, 300, store)).toBe(true);
    expect(store.size()).toBe(1);

    // Replay is rejected
    expect(await consumeApprovalNonce(nonce, 300, store)).toBe(false);

    // Distinct nonce succeeds independently
    expect(await consumeApprovalNonce("nonce_single_use_002", 300, store)).toBe(true);
    expect(store.size()).toBe(2);

    // Advance clock past TTL -> entry expires
    fakeNow += 301 * 1000;
    expect(store.size()).toBe(0);
    expect(await consumeApprovalNonce(nonce, 300, store)).toBe(true);

    // Invalid inputs throw RangeError
    await expect(consumeApprovalNonce("   ", 300, store)).rejects.toThrow(RangeError);
    await expect(consumeApprovalNonce(nonce, 0, store)).rejects.toThrow(RangeError);
    await expect(consumeApprovalNonce(nonce, -10, store)).rejects.toThrow(RangeError);
    await expect(consumeApprovalNonce(nonce, 12.5, store)).rejects.toThrow(RangeError);

    store.clear();
    expect(store.size()).toBe(0);
  });
});

describe("approvals.email", () => {
  it("builds both plain text and HTML bodies with metadata, diff, and Approve/Reject links", () => {
    const context = makeEmailContext();
    const message = buildApprovalEmail(context, {
      from: "Juryrigg <alerts@example.test>",
      to: "maintainer@example.test",
    });

    expect(message.from).toBe("Juryrigg <alerts@example.test>");
    expect(message.to).toBe("maintainer@example.test");
    expect(message.subject).toContain("[Juryrigg]");
    expect(message.subject).toContain("[High]");
    expect(message.subject).toContain("checkout-worker");

    // Plain text assertions
    expect(message.text).toContain(context.incidentTitle);
    expect(message.text).toContain(context.incidentSummary);
    expect(message.text).toContain(context.diagnosisSummary);
    expect(message.text).toContain("acme/checkout-service");
    expect(message.text).toContain("PR #42");
    expect(message.text).toContain("92%");
    expect(message.text).toContain(context.approveUrl);
    expect(message.text).toContain(context.rejectUrl);
    expect(message.text).toContain("-  return cart.amount.toFixed(2);");

    // HTML assertions
    expect(message.html).toContain("<!doctype html>");
    expect(message.html).toContain("ui-monospace");
    expect(message.html).toContain(`href="${context.approveUrl}"`);
    expect(message.html).toContain(`href="${context.rejectUrl}"`);
    expect(message.html).toContain("Approve Fix");
    expect(message.html).toContain("Reject");
    expect(message.html).toContain("acme/checkout-service");
    expect(message.html).toContain("PR #42");
    expect(message.html).toContain("92%");
  });

  it("renders cleanly when optional metadata fields are omitted", () => {
    const context = makeEmailContext({
      ref: undefined,
      prNumber: undefined,
      commitSha: undefined,
      severity: undefined,
      confidence: undefined,
    });
    const message = buildApprovalEmail(context, {
      from: "alerts@example.test",
      to: "maintainer@example.test",
    });

    expect(message.text.length).toBeGreaterThan(0);
    expect(message.html.length).toBeGreaterThan(0);
    expect(message.text).not.toContain("Severity:");
    expect(message.text).not.toContain("Confidence:");
  });

  it("escapes all untrusted HTML/XSS payloads across fields and unified diffs", () => {
    expect(escapeHtml(`<script>alert("x" & 'y')</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;",
    );

    const xssPayload = `<script>alert("xss")</script><img src=x onerror=alert('pwn')>`;
    const context = makeEmailContext({
      incidentTitle: `Crash in ${xssPayload}`,
      incidentSummary: `Error: ${xssPayload}`,
      serviceName: `svc-${xssPayload}`,
      repoName: `org/${xssPayload}`,
      diagnosisSummary: `Escape ${xssPayload} safely.`,
      unifiedDiff: [
        "--- a/src/render.ts",
        "+++ b/src/render.ts",
        "@@ -1,2 +1,2 @@",
        `-const html = "${xssPayload}";`,
        `+const html = escape("${xssPayload}");`,
      ].join("\n"),
    });

    const message = buildApprovalEmail(context, {
      from: "alerts@example.test",
      to: "maintainer@example.test",
    });

    expect(message.html).not.toContain("<script>");
    expect(message.html).not.toContain("<img src=x");
    expect(message.html).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");
    expect(message.html).toContain("&lt;img src=x onerror=alert(&#39;pwn&#39;)&gt;");
  });

  it("safely truncates oversized diffs by line count and character count", () => {
    const longDiff = Array.from({ length: 200 }, (_, i) => `+const line_${i} = ${i};`).join("\n");

    const byLines = truncateDiffPreview(longDiff, { maxLines: 10, maxChars: 10_000 });
    expect(byLines.truncated).toBe(true);
    expect(byLines.totalLines).toBe(200);
    expect(byLines.shownLines).toBe(10);
    expect(byLines.preview).toContain("... [diff truncated:");

    const byChars = truncateDiffPreview(longDiff, { maxLines: 500, maxChars: 120 });
    expect(byChars.truncated).toBe(true);
    expect(byChars.preview).toContain("... [diff truncated:");

    const message = buildApprovalEmail(makeEmailContext({ unifiedDiff: longDiff }), {
      from: "alerts@example.test",
      to: "maintainer@example.test",
      maxDiffLines: 15,
      maxDiffChars: 500,
    });

    expect(message.text).toContain("... [diff truncated:");
    expect(message.html).toContain("... [diff truncated:");
    expect(message.text).not.toContain("line_199");
    expect(message.html).not.toContain("line_199");
  });
});

describe("approvals.ports", () => {
  it("records sent approval emails in memory and supports clear()", async () => {
    const emailPort = createInMemoryApprovalEmailPort();
    const message = buildApprovalEmail(makeEmailContext(), {
      from: "alerts@example.test",
      to: "maintainer@example.test",
    });

    await emailPort.send(message);
    expect(emailPort.sent).toHaveLength(1);
    expect(emailPort.sent[0]).toEqual(message);

    emailPort.clear();
    expect(emailPort.sent).toHaveLength(0);
  });

  it("propagates simulated delivery failures from fake port", async () => {
    const emailPort = createInMemoryApprovalEmailPort({
      failWith: new Error("Simulated Cloudflare Email Service outage"),
    });
    const message = buildApprovalEmail(makeEmailContext(), {
      from: "alerts@example.test",
      to: "maintainer@example.test",
    });

    await expect(emailPort.send(message)).rejects.toThrow(
      "Simulated Cloudflare Email Service outage",
    );
    expect(emailPort.sent).toHaveLength(0);
  });
});
