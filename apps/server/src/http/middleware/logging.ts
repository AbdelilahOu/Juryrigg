import { initLogger, log, type RedactConfig } from "evlog";
import { getLogger } from "evlog/hono";

export const EVLOG_REDACT_CONFIG: RedactConfig = {
  builtins: [
    "creditCard",
    "email",
    "ipv4",
    "phone",
    "jwt",
    "bearer",
    "iban",
    "secrets",
    "apiKeys",
    "privateKey",
    "urlPassword",
  ],
  paths: [
    "cookie",
    "set-cookie",
    "setCookie",
    "authorization",
    "proxy-authorization",
    "x-hub-signature",
    "x-hub-signature-256",
    "x-webhook-signature",
    "x-webhook-secret",
    "x-signature",
    "x-signature-ed25519",
    "x-cloudflare-token",
    "x-artifacts-token",
    "webhookSigningKey",
    "webhook_signing_key",
    "signingKey",
    "signing_key",
    "githubToken",
    "github_token",
    "artifactsToken",
    "artifacts_token",
    "*.cookie",
    "*.set-cookie",
    "*.authorization",
    "*.proxy-authorization",
    "*.x-hub-signature",
    "*.x-hub-signature-256",
    "*.x-webhook-signature",
    "*.x-webhook-secret",
    "*.x-signature",
    "*.x-signature-ed25519",
    "*_secret",
    "*_token",
    "*_key",
    "*Secret",
    "*Token",
    "*Key",
  ],
  patterns: [
    /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g,
    /\bsha256=[a-fA-F0-9]{32,}\b/g,
    /\/approvals\/[A-Za-z0-9._~%-]+/g,
  ],
};

export function initServerLogger(): void {
  initLogger({
    env: { service: "Juryrigg-server" },
    redact: EVLOG_REDACT_CONFIG,
  });
}

export function logOrpcError(error: unknown, handler: "rpc" | "openapi"): void {
  const err = error instanceof Error ? error : new Error(String(error));
  const reqLog = getLogger();
  if (reqLog) {
    reqLog.error(err, { handler });
  } else {
    log.error({ handler, error: err.message });
  }
}
