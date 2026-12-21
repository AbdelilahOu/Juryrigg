import { resolveServerTarget, type ServerTarget } from "./api-binding";

const PROXY_PATH_PREFIXES = ["/api/auth", "/rpc", "/webhooks", "/approvals"] as const;

const HOP_BY_HOP_REQUEST_HEADERS = new Set([
  "connection",
  "content-length",
  "host",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

const HOP_BY_HOP_RESPONSE_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

export function isProxiedPath(pathname: string): boolean {
  return PROXY_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export async function proxyToServer(
  request: Request,
  target: string | ServerTarget | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const { apiBinding, serverUrl } = resolveServerTarget(target);
  if (!apiBinding && !serverUrl) {
    return new Response("API upstream is not configured", {
      status: 503,
      headers: { "cache-control": "no-store" },
    });
  }

  const incomingUrl = new URL(request.url);

  const forwardHeaders = new Headers();
  request.headers.forEach((value, key) => {
    if (!HOP_BY_HOP_REQUEST_HEADERS.has(key.toLowerCase())) {
      forwardHeaders.append(key, value);
    }
  });

  if (!forwardHeaders.has("x-forwarded-host")) {
    forwardHeaders.set("x-forwarded-host", incomingUrl.host);
  }
  if (!forwardHeaders.has("x-forwarded-proto")) {
    forwardHeaders.set("x-forwarded-proto", incomingUrl.protocol.replace(":", ""));
  }

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const body = hasBody ? await request.arrayBuffer() : undefined;
  const init: RequestInit = {
    method: request.method,
    headers: forwardHeaders,
    body,
    redirect: "manual",
  };

  let upstream: Response;
  if (apiBinding) {
    const bindingRequest = new Request(incomingUrl.toString(), init);
    upstream = await apiBinding.fetch(bindingRequest);
  } else {
    const targetUrl = `${serverUrl!.replace(/\/$/, "")}${incomingUrl.pathname}${incomingUrl.search}`;
    upstream = await fetchImpl(targetUrl, init);
  }

  const responseHeaders = new Headers();
  upstream.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (!HOP_BY_HOP_RESPONSE_HEADERS.has(lower) && lower !== "set-cookie") {
      responseHeaders.append(key, value);
    }
  });

  const setCookies =
    typeof upstream.headers.getSetCookie === "function"
      ? upstream.headers.getSetCookie()
      : upstream.headers.has("set-cookie")
        ? [upstream.headers.get("set-cookie")!]
        : [];
  for (const cookie of setCookies) {
    responseHeaders.append("set-cookie", cookie);
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}
