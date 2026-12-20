import { describe, expect, it } from "vite-plus/test";

import { isProxiedPath, proxyToServer } from "./server-proxy";

describe("isProxiedPath", () => {
  it("matches /api/auth and /rpc routes and subpaths", () => {
    expect(isProxiedPath("/api/auth")).toBe(true);
    expect(isProxiedPath("/api/auth/get-session")).toBe(true);
    expect(isProxiedPath("/api/auth/sign-in/email")).toBe(true);
    expect(isProxiedPath("/rpc")).toBe(true);
    expect(isProxiedPath("/rpc/healthCheck")).toBe(true);
  });

  it("does not match unrelated or prefix-collision paths", () => {
    expect(isProxiedPath("/")).toBe(false);
    expect(isProxiedPath("/dashboard")).toBe(false);
    expect(isProxiedPath("/api/authentication")).toBe(false);
    expect(isProxiedPath("/rpcs/healthCheck")).toBe(false);
  });
});

describe("proxyToServer", () => {
  it("forwards request method, query, body, cookies, origin, and preserves multiple set-cookie headers", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;

    const fakeFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;

      const headers = new Headers({
        "content-type": "application/json",
        connection: "keep-alive",
      });
      headers.append("set-cookie", "better-auth.session_token=test-tok-1; Path=/; HttpOnly");
      headers.append("set-cookie", "better-auth.session_data=test-data-1; Path=/; HttpOnly");

      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers,
      });
    };

    const request = new Request("https://app.example.test/api/auth/sign-in/email?foo=bar", {
      method: "POST",
      headers: {
        host: "app.example.test",
        origin: "https://app.example.test",
        cookie: "existing=1",
        "content-type": "application/json",
        connection: "keep-alive",
      },
      body: JSON.stringify({ email: "user@example.test", password: "test-password" }),
    });

    const response = await proxyToServer(request, "https://api.example.test/", fakeFetch);

    expect(capturedUrl).toBe("https://api.example.test/api/auth/sign-in/email?foo=bar");
    expect(capturedInit?.method).toBe("POST");
    expect(capturedInit?.redirect).toBe("manual");

    const forwardedHeaders = new Headers(capturedInit?.headers);
    expect(forwardedHeaders.get("host")).toBeNull();
    expect(forwardedHeaders.get("connection")).toBeNull();
    expect(forwardedHeaders.get("origin")).toBe("https://app.example.test");
    expect(forwardedHeaders.get("cookie")).toBe("existing=1");
    expect(forwardedHeaders.get("x-forwarded-host")).toBe("app.example.test");
    expect(forwardedHeaders.get("x-forwarded-proto")).toBe("https");

    expect(response.status).toBe(200);
    expect(response.headers.get("connection")).toBeNull();
    expect(response.headers.getSetCookie()).toEqual([
      "better-auth.session_token=test-tok-1; Path=/; HttpOnly",
      "better-auth.session_data=test-data-1; Path=/; HttpOnly",
    ]);
  });
});
