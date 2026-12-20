import { describe, expect, it } from "vite-plus/test";

import {
  constantTimeEqual,
  createSha256Signature,
  verifyCloudflareWebhookSignature,
  verifyGitHubSignature,
} from "./verify";

const TEST_GITHUB_SECRET = "test-github-webhook-secret-example-value";
const TEST_CF_SECRET = "test-cf-logpush-secret-example-value";
const SAMPLE_GITHUB_PAYLOAD = JSON.stringify({
  action: "opened",
  repository: { full_name: "example-org/example-repo" },
  pull_request: { number: 42 },
});
const SAMPLE_CF_PAYLOAD = JSON.stringify({
  ScriptName: "example-worker",
  Outcome: "exception",
  Exceptions: [{ Name: "TypeError", Message: "Synthetic test exception" }],
});

describe("constantTimeEqual", () => {
  it("returns true for identical byte arrays", () => {
    const a = new Uint8Array([1, 2, 3, 255]);
    const b = new Uint8Array([1, 2, 3, 255]);
    expect(constantTimeEqual(a, b)).toBe(true);
  });

  it("returns false when a single bit differs", () => {
    const a = new Uint8Array([1, 2, 3, 255]);
    const b = new Uint8Array([1, 2, 3, 254]);
    expect(constantTimeEqual(a, b)).toBe(false);
  });

  it("returns false for different-length arrays including prefix matches", () => {
    const short = new Uint8Array([1, 2, 3]);
    const longer = new Uint8Array([1, 2, 3, 0]);
    const empty = new Uint8Array([]);

    expect(constantTimeEqual(short, longer)).toBe(false);
    expect(constantTimeEqual(longer, short)).toBe(false);
    expect(constantTimeEqual(short, empty)).toBe(false);
    expect(constantTimeEqual(empty, short)).toBe(false);
  });
});

describe("verifyGitHubSignature", () => {
  it("accepts a valid HMAC-SHA256 signature for string, Uint8Array, and ArrayBuffer bodies", async () => {
    const signature = await createSha256Signature(SAMPLE_GITHUB_PAYLOAD, TEST_GITHUB_SECRET);
    const bytes = new TextEncoder().encode(SAMPLE_GITHUB_PAYLOAD);

    expect(await verifyGitHubSignature(SAMPLE_GITHUB_PAYLOAD, signature, TEST_GITHUB_SECRET)).toBe(
      true,
    );
    expect(await verifyGitHubSignature(bytes, signature, TEST_GITHUB_SECRET)).toBe(true);
    expect(await verifyGitHubSignature(bytes.buffer, signature, TEST_GITHUB_SECRET)).toBe(true);
  });

  it("accepts uppercase hex digests with lowercase sha256= prefix", async () => {
    const signature = await createSha256Signature(SAMPLE_GITHUB_PAYLOAD, TEST_GITHUB_SECRET);
    const upperDigest = `sha256=${signature.slice("sha256=".length).toUpperCase()}`;

    expect(
      await verifyGitHubSignature(SAMPLE_GITHUB_PAYLOAD, upperDigest, TEST_GITHUB_SECRET),
    ).toBe(true);
  });

  it("rejects tampered payloads", async () => {
    const signature = await createSha256Signature(SAMPLE_GITHUB_PAYLOAD, TEST_GITHUB_SECRET);

    expect(
      await verifyGitHubSignature(`${SAMPLE_GITHUB_PAYLOAD} `, signature, TEST_GITHUB_SECRET),
    ).toBe(false);
    expect(
      await verifyGitHubSignature(
        SAMPLE_GITHUB_PAYLOAD.replace("42", "43"),
        signature,
        TEST_GITHUB_SECRET,
      ),
    ).toBe(false);
  });

  it("rejects signatures created with a wrong secret", async () => {
    const signature = await createSha256Signature(SAMPLE_GITHUB_PAYLOAD, "wrong-secret-value");

    expect(await verifyGitHubSignature(SAMPLE_GITHUB_PAYLOAD, signature, TEST_GITHUB_SECRET)).toBe(
      false,
    );
  });

  it("rejects missing or empty secrets", async () => {
    const signature = await createSha256Signature(SAMPLE_GITHUB_PAYLOAD, TEST_GITHUB_SECRET);

    expect(await verifyGitHubSignature(SAMPLE_GITHUB_PAYLOAD, signature, "")).toBe(false);
    expect(await verifyGitHubSignature(SAMPLE_GITHUB_PAYLOAD, signature, null)).toBe(false);
    expect(await verifyGitHubSignature(SAMPLE_GITHUB_PAYLOAD, signature, undefined)).toBe(false);
  });

  it("rejects missing, malformed, wrong-prefix, or wrong-length signature headers", async () => {
    const valid = await createSha256Signature(SAMPLE_GITHUB_PAYLOAD, TEST_GITHUB_SECRET);
    const hex = valid.slice("sha256=".length);

    const invalidHeaders = [
      null,
      undefined,
      "",
      hex,
      `sha1=${hex}`,
      `SHA256=${hex}`,
      "sha256=",
      `sha256=${hex.slice(0, 62)}`,
      `sha256=${hex}00`,
      `sha256=${"g".repeat(64)}`,
      ` sha256=${hex}`,
      `sha256=${hex} `,
    ];

    for (const header of invalidHeaders) {
      expect(await verifyGitHubSignature(SAMPLE_GITHUB_PAYLOAD, header, TEST_GITHUB_SECRET)).toBe(
        false,
      );
    }
  });
});

describe("verifyCloudflareWebhookSignature", () => {
  it("accepts a valid X-Juryrigg-Signature HMAC header (Headers and plain record)", async () => {
    const signature = await createSha256Signature(SAMPLE_CF_PAYLOAD, TEST_CF_SECRET);

    const headers = new Headers({ "X-Juryrigg-Signature": signature });
    expect(await verifyCloudflareWebhookSignature(SAMPLE_CF_PAYLOAD, headers, TEST_CF_SECRET)).toBe(
      true,
    );

    expect(
      await verifyCloudflareWebhookSignature(
        SAMPLE_CF_PAYLOAD,
        { "x-juryrigg-signature": signature },
        TEST_CF_SECRET,
      ),
    ).toBe(true);
  });

  it("rejects tampered payloads or invalid X-Juryrigg-Signature without falling back to shared secret", async () => {
    const validSignature = await createSha256Signature(SAMPLE_CF_PAYLOAD, TEST_CF_SECRET);

    expect(
      await verifyCloudflareWebhookSignature(
        `${SAMPLE_CF_PAYLOAD}!`,
        new Headers({ "X-Juryrigg-Signature": validSignature }),
        TEST_CF_SECRET,
      ),
    ).toBe(false);

    expect(
      await verifyCloudflareWebhookSignature(
        SAMPLE_CF_PAYLOAD,
        new Headers({
          "X-Juryrigg-Signature": "sha256=deadbeef",
          "X-Webhook-Secret": TEST_CF_SECRET,
        }),
        TEST_CF_SECRET,
      ),
    ).toBe(false);
  });

  it("accepts a valid X-Webhook-Secret header", async () => {
    expect(
      await verifyCloudflareWebhookSignature(
        SAMPLE_CF_PAYLOAD,
        new Headers({ "X-Webhook-Secret": TEST_CF_SECRET }),
        TEST_CF_SECRET,
      ),
    ).toBe(true);
  });

  it("rejects invalid X-Webhook-Secret values including different-length prefixes", async () => {
    const candidates = [
      "",
      TEST_CF_SECRET.slice(0, -1),
      `${TEST_CF_SECRET}x`,
      "completely-different-secret",
    ];

    for (const candidate of candidates) {
      expect(
        await verifyCloudflareWebhookSignature(
          SAMPLE_CF_PAYLOAD,
          new Headers({ "X-Webhook-Secret": candidate }),
          TEST_CF_SECRET,
        ),
      ).toBe(false);
    }
  });

  it("accepts a valid Authorization Bearer token", async () => {
    expect(
      await verifyCloudflareWebhookSignature(
        SAMPLE_CF_PAYLOAD,
        new Headers({ Authorization: `Bearer ${TEST_CF_SECRET}` }),
        TEST_CF_SECRET,
      ),
    ).toBe(true);

    expect(
      await verifyCloudflareWebhookSignature(
        SAMPLE_CF_PAYLOAD,
        { authorization: `bearer ${TEST_CF_SECRET}` },
        TEST_CF_SECRET,
      ),
    ).toBe(true);
  });

  it("rejects invalid Authorization headers", async () => {
    const candidates = [
      "",
      "Bearer ",
      `Basic ${TEST_CF_SECRET}`,
      `Bearer ${TEST_CF_SECRET.slice(0, -1)}`,
      `Bearer ${TEST_CF_SECRET}extra`,
    ];

    for (const candidate of candidates) {
      expect(
        await verifyCloudflareWebhookSignature(
          SAMPLE_CF_PAYLOAD,
          new Headers({ Authorization: candidate }),
          TEST_CF_SECRET,
        ),
      ).toBe(false);
    }
  });

  it("rejects requests with no credential headers or empty configured secret", async () => {
    expect(
      await verifyCloudflareWebhookSignature(SAMPLE_CF_PAYLOAD, new Headers(), TEST_CF_SECRET),
    ).toBe(false);

    expect(
      await verifyCloudflareWebhookSignature(
        SAMPLE_CF_PAYLOAD,
        new Headers({ "X-Webhook-Secret": TEST_CF_SECRET }),
        "",
      ),
    ).toBe(false);

    expect(
      await verifyCloudflareWebhookSignature(
        SAMPLE_CF_PAYLOAD,
        new Headers({ "X-Webhook-Secret": TEST_CF_SECRET }),
        undefined,
      ),
    ).toBe(false);
  });
});
