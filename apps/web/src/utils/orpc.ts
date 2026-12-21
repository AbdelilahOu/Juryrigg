import type { AppRouterClient } from "@Juryrigg/api/routers/index";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { getRequestEvent } from "@solidjs/web";
import { QueryCache, QueryClient } from "@tanstack/solid-query";

import { ENV } from "../env.public";
import { getApiServiceBinding } from "../lib/api-binding";

const link = new RPCLink({
  url: () => {
    if (typeof window !== "undefined") {
      return `${window.location.origin}/rpc`;
    }
    const req = getRequestEvent()?.request;
    if (req) {
      return new URL("/rpc", req.url).toString();
    }
    if (ENV.VITE_SERVER_URL) {
      return `${ENV.VITE_SERVER_URL.replace(/\/$/, "")}/rpc`;
    }
    return "http://localhost:3000/rpc";
  },
  headers: () => {
    const req = getRequestEvent()?.request;
    if (!req) {
      return {};
    }
    const headers: Record<string, string> = {};
    const cookie = req.headers.get("cookie");
    if (cookie) {
      headers.cookie = cookie;
    }
    headers.origin = req.headers.get("origin") ?? new URL(req.url).origin;
    return headers;
  },
  async fetch(url, options) {
    if (typeof window === "undefined") {
      const apiBinding = await getApiServiceBinding();
      if (apiBinding) {
        return apiBinding.fetch(url, options);
      }
      if (ENV.VITE_SERVER_URL) {
        const parsed = new URL(String(url));
        const fallbackUrl = `${ENV.VITE_SERVER_URL.replace(/\/$/, "")}${parsed.pathname}${parsed.search}`;
        return fetch(fallbackUrl, {
          ...options,
          credentials: "include",
        });
      }
    }
    return fetch(url, {
      ...options,
      credentials: "include",
    });
  },
});

export const client: AppRouterClient = createORPCClient(link);

export const orpc = createTanstackQueryUtils(client);

export function createQueryClient() {
  return new QueryClient({
    queryCache: new QueryCache({
      onError: (error) => {
        console.error(`Error: ${error.message}`);
      },
    }),
  });
}
