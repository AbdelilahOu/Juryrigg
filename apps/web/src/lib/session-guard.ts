import { resolveServerTarget, type ServerTarget } from "./api-binding";

export const PROTECTED_ROUTE_PREFIXES = ["/dashboard"] as const;

export type SsrSessionCheckResult =
  | { status: "authenticated" }
  | { status: "unauthenticated" }
  | { status: "upstream_error" };

export function isProtectedRoute(pathname: string): boolean {
  return PROTECTED_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export async function checkSsrSession(
  request: Request,
  target: string | ServerTarget | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<SsrSessionCheckResult> {
  const cookie = request.headers.get("cookie");
  if (!cookie) {
    return { status: "unauthenticated" };
  }

  const { apiBinding, serverUrl } = resolveServerTarget(target);
  if (!apiBinding && !serverUrl) {
    return { status: "upstream_error" };
  }

  const init: RequestInit = {
    method: "GET",
    headers: {
      cookie,
      accept: "application/json",
    },
    redirect: "manual",
  };

  try {
    let response: Response;
    if (apiBinding) {
      const sessionUrl = new URL("/api/auth/get-session", request.url).toString();
      response = await apiBinding.fetch(new Request(sessionUrl, init));
    } else {
      const sessionUrl = `${serverUrl!.replace(/\/$/, "")}/api/auth/get-session`;
      response = await fetchImpl(sessionUrl, init);
    }

    if (!response.ok) {
      return response.status >= 500 ? { status: "upstream_error" } : { status: "unauthenticated" };
    }

    const data = (await response.json()) as { session?: unknown; user?: unknown } | null;
    if (data && typeof data === "object" && data.session && data.user) {
      return { status: "authenticated" };
    }

    return { status: "unauthenticated" };
  } catch {
    return { status: "upstream_error" };
  }
}

export async function enforceSsrSessionGuard(
  request: Request,
  target: string | ServerTarget | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  if (!isProtectedRoute(pathname)) {
    return null;
  }

  const result = await checkSsrSession(request, target, fetchImpl);
  if (result.status === "authenticated") {
    return null;
  }

  if (result.status === "upstream_error") {
    return new Response("Authentication service unavailable", {
      status: 503,
      headers: { "cache-control": "no-store" },
    });
  }

  return new Response(null, {
    status: 302,
    headers: {
      location: "/login",
      "cache-control": "no-store",
    },
  });
}
