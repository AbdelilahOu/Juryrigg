import { approvalTokenPayloadSchema, type ApprovalTokenPayload } from "./approvals.schemas";

export const APPROVAL_NONCE_KV_PREFIX = "approval:nonce:";

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const HMAC_SHA256_BYTES = 32;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

export type VerifyApprovalTokenErrorCode =
  | "INVALID_SECRET"
  | "MALFORMED_TOKEN"
  | "INVALID_SIGNATURE"
  | "INVALID_PAYLOAD"
  | "EXPIRED_TOKEN";

export type VerifyApprovalTokenResult =
  | { ok: true; payload: ApprovalTokenPayload }
  | { ok: false; code: VerifyApprovalTokenErrorCode; message: string };

/**
 * Injectable single-use nonce store (backed by KV in production per ADR-010).
 */
export interface ApprovalNonceStore {
  has(key: string): Promise<boolean>;
  markUsed(key: string, ttlSeconds: number): Promise<void>;
}

export interface InMemoryApprovalNonceStore extends ApprovalNonceStore {
  clear(): void;
  size(): number;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(input: string): Uint8Array | null {
  if (input.length === 0 || !BASE64URL_RE.test(input)) {
    return null;
  }

  const remainder = input.length % 4;
  if (remainder === 1) {
    return null;
  }

  const base64 =
    input.replace(/-/g, "+").replace(/_/g, "/") +
    (remainder === 0 ? "" : "=".repeat(4 - remainder));

  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

async function computeHmacSha256(data: string, secret: string): Promise<Uint8Array> {
  const key = await importHmacKey(secret);
  const signatureBuffer = await crypto.subtle.sign("HMAC", key, textEncoder.encode(data));
  return new Uint8Array(signatureBuffer);
}

/**
 * Constant-time byte array comparison to prevent timing side-channels when
 * validating HMAC signatures.
 */
function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  const maxLength = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLength; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

/**
 * Generates a cryptographically random URL-safe approval nonce.
 */
export function createApprovalNonce(byteLength = 16): string {
  if (!Number.isInteger(byteLength) || byteLength < 8 || byteLength > 64) {
    throw new RangeError(`byteLength must be an integer between 8 and 64, received ${byteLength}`);
  }
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

/**
 * Signs an approval token payload using Web Crypto HMAC-SHA256.
 * Output format: `<base64url(payload)>.<base64url(hmac-sha256)>`.
 */
export async function signApprovalToken(
  rawPayload: ApprovalTokenPayload,
  secret: string,
): Promise<string> {
  if (typeof secret !== "string" || secret.length === 0) {
    throw new Error("Approval token signing secret must be a non-empty string.");
  }

  const payload = approvalTokenPayloadSchema.parse(rawPayload);
  const encodedPayload = bytesToBase64Url(textEncoder.encode(JSON.stringify(payload)));
  const signatureBytes = await computeHmacSha256(encodedPayload, secret);
  const encodedSignature = bytesToBase64Url(signatureBytes);

  return `${encodedPayload}.${encodedSignature}`;
}

/**
 * Verifies an approval token's HMAC-SHA256 signature in constant time, validates
 * the payload strictly against `approvalTokenPayloadSchema`, and checks `exp`
 * (epoch seconds) against `nowMs` (defaults to `Date.now()`).
 */
export async function verifyApprovalToken(
  token: string,
  secret: string,
  nowMs: number = Date.now(),
): Promise<VerifyApprovalTokenResult> {
  if (typeof secret !== "string" || secret.length === 0) {
    return {
      ok: false,
      code: "INVALID_SECRET",
      message: "Approval token verification secret must be a non-empty string.",
    };
  }

  if (typeof token !== "string" || token.length === 0) {
    return {
      ok: false,
      code: "MALFORMED_TOKEN",
      message: "Approval token must be a non-empty string.",
    };
  }

  const parts = token.split(".");
  if (parts.length !== 2) {
    return {
      ok: false,
      code: "MALFORMED_TOKEN",
      message: "Approval token must have exactly two dot-separated segments.",
    };
  }

  const encodedPayload = parts[0] ?? "";
  const encodedSignature = parts[1] ?? "";

  if (!BASE64URL_RE.test(encodedPayload) || !BASE64URL_RE.test(encodedSignature)) {
    return {
      ok: false,
      code: "MALFORMED_TOKEN",
      message: "Approval token segments must be valid base64url strings.",
    };
  }

  const providedSignature = base64UrlToBytes(encodedSignature);
  if (!providedSignature || providedSignature.length !== HMAC_SHA256_BYTES) {
    return {
      ok: false,
      code: "INVALID_SIGNATURE",
      message: "Approval token signature is invalid.",
    };
  }

  const expectedSignature = await computeHmacSha256(encodedPayload, secret);
  if (!constantTimeEqual(providedSignature, expectedSignature)) {
    return {
      ok: false,
      code: "INVALID_SIGNATURE",
      message: "Approval token signature mismatch.",
    };
  }

  const payloadBytes = base64UrlToBytes(encodedPayload);
  if (!payloadBytes) {
    return {
      ok: false,
      code: "INVALID_PAYLOAD",
      message: "Approval token payload could not be decoded.",
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(textDecoder.decode(payloadBytes));
  } catch {
    return {
      ok: false,
      code: "INVALID_PAYLOAD",
      message: "Approval token payload is not valid UTF-8 JSON.",
    };
  }

  const validated = approvalTokenPayloadSchema.safeParse(parsedJson);
  if (!validated.success) {
    return {
      ok: false,
      code: "INVALID_PAYLOAD",
      message: "Approval token payload failed schema validation.",
    };
  }

  const nowSeconds = Math.floor(nowMs / 1000);
  if (validated.data.exp <= nowSeconds) {
    return {
      ok: false,
      code: "EXPIRED_TOKEN",
      message: "Approval token has expired.",
    };
  }

  return {
    ok: true,
    payload: validated.data,
  };
}

export function buildApprovalNonceKey(nonce: string): string {
  return `${APPROVAL_NONCE_KV_PREFIX}${nonce}`;
}

/**
 * Guarantees single-use replay protection for an approval nonce.
 * Returns `true` if the nonce was unused and has now been marked as consumed;
 * returns `false` if the nonce was already used.
 */
export async function consumeApprovalNonce(
  nonce: string,
  ttlSeconds: number,
  store: ApprovalNonceStore,
): Promise<boolean> {
  const normalizedNonce = nonce.trim();
  if (normalizedNonce.length === 0) {
    throw new RangeError("Approval nonce must be a non-empty string.");
  }

  if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
    throw new RangeError(`ttlSeconds must be a positive integer, received ${ttlSeconds}`);
  }

  const key = buildApprovalNonceKey(normalizedNonce);
  if (await store.has(key)) {
    return false;
  }

  await store.markUsed(key, ttlSeconds);
  return true;
}

/**
 * In-memory `ApprovalNonceStore` implementation for unit tests and offline dev.
 */
export function createInMemoryApprovalNonceStore(
  nowMs: () => number = () => Date.now(),
): InMemoryApprovalNonceStore {
  const entries = new Map<string, number>();

  function pruneIfExpired(key: string): boolean {
    const expiresAtMs = entries.get(key);
    if (expiresAtMs === undefined) {
      return false;
    }
    if (expiresAtMs <= nowMs()) {
      entries.delete(key);
      return false;
    }
    return true;
  }

  return {
    async has(key: string): Promise<boolean> {
      return pruneIfExpired(key);
    },
    async markUsed(key: string, ttlSeconds: number): Promise<void> {
      if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
        throw new RangeError(`ttlSeconds must be a positive integer, received ${ttlSeconds}`);
      }
      entries.set(key, nowMs() + ttlSeconds * 1000);
    },
    clear(): void {
      entries.clear();
    },
    size(): number {
      const current = nowMs();
      for (const [key, expiresAtMs] of entries) {
        if (expiresAtMs <= current) {
          entries.delete(key);
        }
      }
      return entries.size;
    },
  };
}
