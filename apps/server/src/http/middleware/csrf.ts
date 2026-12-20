import type { EvlogVariables } from "evlog/hono";
import type { MiddlewareHandler } from "hono";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export const DEFAULT_CSRF_EXEMPT_PREFIXES = ["/webhooks", "/approvals"] as const;

export type CsrfGuardOptions = {
  trustedOrigins: readonly string[];
  exemptPrefixes?: readonly string[];
};

export function normalizeOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function isCsrfExemptPath(
  pathname: string,
  exemptPrefixes: readonly string[] = DEFAULT_CSRF_EXEMPT_PREFIXES,
): boolean {
  return exemptPrefixes.some((prefix) => {
    const normalized = prefix.endsWith("/") && prefix.length > 1 ? prefix.slice(0, -1) : prefix;
    return pathname === normalized || pathname.startsWith(`${normalized}/`);
  });
}

export function createCsrfGuard(options: CsrfGuardOptions): MiddlewareHandler<EvlogVariables> {
  const trustedOrigins = new Set(
    options.trustedOrigins
      .map((origin) => normalizeOrigin(origin))
      .filter((origin): origin is string => origin !== null),
  );
  const exemptPrefixes = options.exemptPrefixes ?? DEFAULT_CSRF_EXEMPT_PREFIXES;

  return async (c, next) => {
    if (!MUTATING_METHODS.has(c.req.method.toUpperCase())) {
      return next();
    }

    if (isCsrfExemptPath(c.req.path, exemptPrefixes)) {
      return next();
    }

    const rawOrigin = c.req.header("origin");
    if (!rawOrigin) {
      c.get("log")?.set({ csrf: { rejected: true, reason: "missing_origin" } });
      return c.json({ error: "Forbidden", message: "Missing Origin header" }, 403);
    }

    const origin = normalizeOrigin(rawOrigin);
    if (!origin || !trustedOrigins.has(origin)) {
      c.get("log")?.set({ csrf: { rejected: true, reason: "untrusted_origin" } });
      return c.json({ error: "Forbidden", message: "Untrusted Origin header" }, 403);
    }

    return next();
  };
}
