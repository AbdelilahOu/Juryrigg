import type { IncidentSource } from "./ingestion.schemas";

const MAX_STACK_FRAMES = 8;

const ISO_TIMESTAMP_RE =
  /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/g;
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const REQUEST_ID_KV_RE =
  /\b(?:request[_-]?id|req[_-]?id|trace[_-]?id|correlation[_-]?id|cf[_-]?ray|ray[_-]?id|span[_-]?id)\s*[:=]\s*["']?[a-zA-Z0-9._-]+["']?/gi;
const PREFIXED_ID_RE = /\b(?:req|trace|ray|span|corr|inv|run)_[a-zA-Z0-9]{6,}\b/gi;
const HEX_ADDRESS_RE = /\b0x[0-9a-f]{4,}\b/gi;
const LONG_HEX_RE = /\b[0-9a-f]{16,}\b/gi;
const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/g;
const DURATION_RE = /\b\d+(?:\.\d+)?(?:ms|us|ns|s)\b/gi;
const LONG_NUMBER_RE = /\b\d{4,}\b/g;
const URL_ORIGIN_RE = /https?:\/\/[^/\s)]+/gi;
const URL_QUERY_RE = /\?[^\s):]+/g;
const CHUNK_HASH_RE = /([.-])[0-9a-f]{8,}(\.(?:m?js|cjs|ts|tsx|jsx))\b/gi;
const FRAME_LINE_COL_RE = /:(\d+)(?::(\d+))?(?=[)\s]|$)/g;

export interface FingerprintInput {
  source: IncidentSource;
  serviceName: string;
  errorMessage: string;
  stackTrace?: string | null;
  contextKey?: string | null;
}

/**
 * Strips volatile runtime tokens (timestamps, UUIDs, request/ray IDs, hex addresses,
 * IPs, durations, and large numeric IDs) from error messages and stack frames.
 */
export function normalizeErrorText(input: string): string {
  return input
    .replace(ISO_TIMESTAMP_RE, "<timestamp>")
    .replace(UUID_RE, "<uuid>")
    .replace(REQUEST_ID_KV_RE, "<request_id>")
    .replace(PREFIXED_ID_RE, "<id>")
    .replace(HEX_ADDRESS_RE, "<hex>")
    .replace(LONG_HEX_RE, "<hex>")
    .replace(IPV4_RE, "<ip>")
    .replace(DURATION_RE, "<duration>")
    .replace(LONG_NUMBER_RE, "<num>")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Normalizes a stack trace into a deterministic sequence of top frames,
 * removing volatile origins, bundle hashes, and line/column number jitter.
 */
export function normalizeStackTrace(stackTrace: string): string {
  const lines = stackTrace
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const normalizedFrames = lines.slice(0, MAX_STACK_FRAMES).map((line) => {
    const cleaned = line
      .replace(URL_ORIGIN_RE, "<origin>")
      .replace(URL_QUERY_RE, "")
      .replace(CHUNK_HASH_RE, "$1<hash>$2")
      .replace(FRAME_LINE_COL_RE, ":<loc>");

    return normalizeErrorText(cleaned);
  });

  return normalizedFrames.join("\n");
}

/**
 * Builds the canonical text payload hashed to produce an incident fingerprint.
 */
export function buildFingerprintCanonicalString(input: FingerprintInput): string {
  const normalizedService = input.serviceName.trim().toLowerCase();
  const normalizedMessage = normalizeErrorText(input.errorMessage);
  const normalizedStack = input.stackTrace ? normalizeStackTrace(input.stackTrace) : "";
  const normalizedContext = input.contextKey ? input.contextKey.trim().toLowerCase() : "";

  return [
    `source:${input.source}`,
    `service:${normalizedService}`,
    `context:${normalizedContext}`,
    `message:${normalizedMessage}`,
    `stack:${normalizedStack}`,
  ].join("\n");
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * Computes a deterministic 64-character lowercase hex SHA-256 fingerprint using Web Crypto.
 */
export async function computeIncidentFingerprint(input: FingerprintInput): Promise<string> {
  const canonical = buildFingerprintCanonicalString(input);
  const encoded = new TextEncoder().encode(canonical);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return bytesToHex(new Uint8Array(digest));
}
