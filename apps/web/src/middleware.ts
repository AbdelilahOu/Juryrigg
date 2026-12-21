import type { StartMiddleware } from "@solidjs/vite-plugin";
import { createAPIHandler } from "filesystem-routing/api";
import routes from "virtual:file-routes";

import { ENV } from "./env.public";
import { getApiServiceBinding } from "./lib/api-binding";
import { isProxiedPath, proxyToServer } from "./lib/server-proxy";
import { enforceSsrSessionGuard, isProtectedRoute } from "./lib/session-guard";

const handleAPI = createAPIHandler(routes);

export default (async (event, next) => {
  const { pathname } = new URL(event.request.url);

  if (isProxiedPath(pathname)) {
    const apiBinding = await getApiServiceBinding();
    return proxyToServer(event.request, {
      apiBinding,
      serverUrl: ENV.VITE_SERVER_URL,
    });
  }

  if (isProtectedRoute(pathname)) {
    const apiBinding = await getApiServiceBinding();
    const guardResponse = await enforceSsrSessionGuard(event.request, {
      apiBinding,
      serverUrl: ENV.VITE_SERVER_URL,
    });
    if (guardResponse) {
      return guardResponse;
    }
  }

  const response = await handleAPI(event.request, next);

  if (isProtectedRoute(pathname) && !response.headers.has("cache-control")) {
    const headers = new Headers(response.headers);
    headers.set("cache-control", "private, no-store");
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }

  return response;
}) satisfies StartMiddleware;
