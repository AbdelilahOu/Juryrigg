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
  serverUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SsrSessionCheckResult> {
  const cookie = request.headers.get("cookie");
  if (!cookie) {
    return { status: "unauthenticated" };
  }

  const sessionUrl = `${serverUrl.replace(/\/$/, "")}/api/auth/get-session`;

  try {
    const response = await fetchImpl(sessionUrl, {
      method: "GET",
      headers: {
        cookie,
        accept: "application/json",
      },
      redirect: "manual",
    });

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
  serverUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  if (!isProtectedRoute(pathname)) {
    return null;
  }

  const result = await checkSsrSession(request, serverUrl, fetchImpl);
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
