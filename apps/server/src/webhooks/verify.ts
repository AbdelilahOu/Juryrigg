const encoder = new TextEncoder();

export const GITHUB_SIGNATURE_HEADER = "x-hub-signature-256";
export const CLOUDFLARE_HMAC_SIGNATURE_HEADER = "x-juryrigg-signature";
export const CLOUDFLARE_SHARED_SECRET_HEADER = "x-webhook-secret";
export const AUTHORIZATION_HEADER = "authorization";

const SHA256_PREFIX = "sha256=";
const SHA256_HEX_LENGTH = 64;

export type RawWebhookBody = string | Uint8Array | ArrayBuffer;

export type WebhookHeaders = Headers | Readonly<Record<string, string | undefined>>;

function toBytes(input: RawWebhookBody): Uint8Array<ArrayBuffer> {
  if (typeof input === "string") {
    return encoder.encode(input);
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input);
  }
  const copy = new Uint8Array(new ArrayBuffer(input.byteLength));
  copy.set(input);
  return copy;
}

function getHeader(headers: WebhookHeaders, name: string): string | null {
  if (headers instanceof Headers) {
    return headers.get(name);
  }
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target && typeof value === "string") {
      return value;
    }
  }
  return null;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length !== SHA256_HEX_LENGTH) {
    return null;
  }
  const bytes = new Uint8Array(SHA256_HEX_LENGTH / 2);
  for (let i = 0; i < bytes.length; i++) {
    const hi = hexCharToNibble(hex.charCodeAt(i * 2));
    const lo = hexCharToNibble(hex.charCodeAt(i * 2 + 1));
    if (hi < 0 || lo < 0) {
      return null;
    }
    bytes[i] = (hi << 4) | lo;
  }
  return bytes;
}

function hexCharToNibble(code: number): number {
  if (code >= 48 && code <= 57) {
    return code - 48; // 0-9
  }
  if (code >= 97 && code <= 102) {
    return code - 87; // a-f
  }
  if (code >= 65 && code <= 70) {
    return code - 55; // A-F
  }
  return -1;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }
  return out;
}

function parseSha256SignatureHeader(header: string): Uint8Array | null {
  if (!header.startsWith(SHA256_PREFIX)) {
    return null;
  }
  return hexToBytes(header.slice(SHA256_PREFIX.length));
}

/**
 * Constant-time byte comparison that avoids early-return timing leaks,
 * including when inputs have different lengths.
 */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    const byteA = i < a.length ? a[i]! : 0;
    const byteB = i < b.length ? b[i]! : 0;
    diff |= byteA ^ byteB;
  }
  return diff === 0;
}

/**
 * Computes a Web Crypto HMAC-SHA256 digest over the raw webhook payload.
 */
export async function computeHmacSha256(
  rawBody: RawWebhookBody,
  secret: string,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, toBytes(rawBody));
  return new Uint8Array(signature);
}

/**
 * Produces a `sha256=<hex>` signature header value for a payload and secret.
 */
export async function createSha256Signature(
  rawBody: RawWebhookBody,
  secret: string,
): Promise<string> {
  const digest = await computeHmacSha256(rawBody, secret);
  return `${SHA256_PREFIX}${bytesToHex(digest)}`;
}

async function verifyHmacSha256Header(
  rawBody: RawWebhookBody,
  signatureHeader: string | null | undefined,
  secret: string | null | undefined,
): Promise<boolean> {
  if (!secret || !signatureHeader) {
    return false;
  }
  const provided = parseSha256SignatureHeader(signatureHeader);
  if (!provided) {
    return false;
  }
  const expected = await computeHmacSha256(rawBody, secret);
  return constantTimeEqual(provided, expected);
}

/**
 * Verifies a GitHub webhook `X-Hub-Signature-256` (`sha256=<hex>`) header
 * using Web Crypto HMAC-SHA256 and constant-time comparison.
 */
export async function verifyGitHubSignature(
  rawBody: RawWebhookBody,
  signatureHeader: string | null | undefined,
  secret: string | null | undefined,
): Promise<boolean> {
  return verifyHmacSha256Header(rawBody, signatureHeader, secret);
}

/**
 * Verifies a Cloudflare / Logpush webhook request using either:
 * 1. `X-Juryrigg-Signature: sha256=<hex>` (Web Crypto HMAC-SHA256 over raw body),
 * 2. `X-Webhook-Secret: <secret>` (constant-time shared secret header), or
 * 3. `Authorization: Bearer <secret>` (constant-time bearer token).
 */
export async function verifyCloudflareWebhookSignature(
  rawBody: RawWebhookBody,
  headers: WebhookHeaders,
  secret: string | null | undefined,
): Promise<boolean> {
  if (!secret) {
    return false;
  }

  const hmacHeader = getHeader(headers, CLOUDFLARE_HMAC_SIGNATURE_HEADER);
  if (hmacHeader !== null) {
    return verifyHmacSha256Header(rawBody, hmacHeader, secret);
  }

  const expectedSecretBytes = encoder.encode(secret);

  const sharedSecretHeader = getHeader(headers, CLOUDFLARE_SHARED_SECRET_HEADER);
  if (sharedSecretHeader !== null) {
    if (sharedSecretHeader.length === 0) {
      return false;
    }
    return constantTimeEqual(encoder.encode(sharedSecretHeader), expectedSecretBytes);
  }

  const authorizationHeader = getHeader(headers, AUTHORIZATION_HEADER);
  if (authorizationHeader !== null) {
    if (authorizationHeader.slice(0, 7).toLowerCase() !== "bearer ") {
      return false;
    }
    const token = authorizationHeader.slice(7);
    if (token.length === 0) {
      return false;
    }
    return constantTimeEqual(encoder.encode(token), expectedSecretBytes);
  }

  return false;
}
