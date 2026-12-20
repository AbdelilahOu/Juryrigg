import { createRequestLogger, type WideEvent } from "evlog";
import { describe, expect, it } from "vite-plus/test";

import { EVLOG_REDACT_CONFIG, initServerLogger } from "./logging";

describe("EVLOG_REDACT_CONFIG", () => {
  it("redacts sensitive headers, signing keys, and GitHub/Artifacts tokens", async () => {
    const captured: WideEvent[] = [];

    initServerLogger();
    const logger = createRequestLogger({ method: "POST", path: "/webhooks/github" });
    logger.set({
      headers: {
        cookie: "better-auth.session_token=super-secret-cookie",
        authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig",
        "x-hub-signature-256":
          "sha256=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      },
      webhookSigningKey: "whsec_test_signing_key_12345",
      githubToken: "ghp_1234567890abcdef1234567890abcdef1234",
      artifactsToken: "art_test_token_abcdef1234567890",
      note: "leaked github_pat_1234567890abcdef1234567890abcdef and sha256=0123456789abcdef0123456789abcdef",
    });

    const emitted = logger.emit();
    if (emitted) {
      captured.push(emitted);
    }

    expect(EVLOG_REDACT_CONFIG.builtins).toContain("apiKeys");
    expect(EVLOG_REDACT_CONFIG.builtins).toContain("secrets");
    expect(captured.length).toBe(1);

    const serialized = JSON.stringify(captured[0]);
    expect(serialized).not.toContain("super-secret-cookie");
    expect(serialized).not.toContain("eyJhbGciOiJIUzI1NiJ9.payload.sig");
    expect(serialized).not.toContain("whsec_test_signing_key_12345");
    expect(serialized).not.toContain("ghp_1234567890abcdef1234567890abcdef1234");
    expect(serialized).not.toContain("art_test_token_abcdef1234567890");
    expect(serialized).not.toContain("github_pat_1234567890abcdef1234567890abcdef");
    expect(serialized).not.toContain("0123456789abcdef0123456789abcdef");
  });

  it("redacts signed approval tokens in request paths", () => {
    initServerLogger();
    const fakeSignedToken =
      "eyJpbmNpZGVudElkIjoiaW5jLTEifQ.AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde";
    const logger = createRequestLogger({
      method: "POST",
      path: `/approvals/${fakeSignedToken}`,
    });
    const emitted = logger.emit();
    const serialized = JSON.stringify(emitted);
    expect(serialized).not.toContain(fakeSignedToken);
    expect(serialized).not.toContain("eyJpbmNpZGVudElkIjoiaW5jLTEifQ");
  });
});
