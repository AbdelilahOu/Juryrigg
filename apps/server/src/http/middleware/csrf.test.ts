import type { EvlogVariables } from "evlog/hono";
import { Hono } from "hono";
import { describe, expect, it } from "vite-plus/test";

import { createCsrfGuard } from "./csrf";

function createTestApp() {
  const app = new Hono<EvlogVariables>();
  app.use(
    "/*",
    createCsrfGuard({
      trustedOrigins: ["https://app.example.test"],
    }),
  );
  app.all("/*", (c) => c.json({ ok: true }));
  return app;
}

describe("createCsrfGuard", () => {
  it("allows safe methods without an Origin header", async () => {
    const app = createTestApp();

    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      const res = await app.request("https://api.example.test/rpc/healthCheck", { method });
      expect(res.status).toBe(200);
    }
  });

  it("rejects mutating requests with missing Origin with 403", async () => {
    const app = createTestApp();

    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const res = await app.request("https://api.example.test/rpc/update", { method });
      expect(res.status).toBe(403);
    }
  });

  it("rejects mutating requests with untrusted or null Origin with 403", async () => {
    const app = createTestApp();

    for (const origin of ["https://evil.example.test", "null", "not-a-url"]) {
      const res = await app.request("https://api.example.test/api/auth/sign-in/email", {
        method: "POST",
        headers: { origin },
      });
      expect(res.status).toBe(403);
    }
  });

  it("allows mutating requests from a trusted Origin", async () => {
    const app = createTestApp();

    const res = await app.request("https://api.example.test/rpc/privateData", {
      method: "POST",
      headers: { origin: "https://app.example.test" },
    });
    expect(res.status).toBe(200);
  });

  it("exempts configured webhook and approval callback routes from Origin enforcement", async () => {
    const app = createTestApp();

    const exemptWebhookRes = await app.request("https://api.example.test/webhooks/github", {
      method: "POST",
    });
    expect(exemptWebhookRes.status).toBe(200);

    const exemptApprovalRes = await app.request("https://api.example.test/approvals/signed-token", {
      method: "POST",
    });
    expect(exemptApprovalRes.status).toBe(200);

    const nonExemptWebhookRes = await app.request("https://api.example.test/webhooks-other", {
      method: "POST",
    });
    expect(nonExemptWebhookRes.status).toBe(403);

    const nonExemptApprovalRes = await app.request("https://api.example.test/approvals-other", {
      method: "POST",
    });
    expect(nonExemptApprovalRes.status).toBe(403);
  });
});
