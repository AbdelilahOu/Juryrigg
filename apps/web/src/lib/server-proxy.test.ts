import { describe, expect, it } from "vite-plus/test";

import type { ServiceFetcher } from "./api-binding";
import { isProxiedPath, proxyToServer } from "./server-proxy";

describe("isProxiedPath", () => {
  it("matches /api/auth, /rpc, /webhooks, and /approvals routes and subpaths", () => {
    expect(isProxiedPath("/api/auth")).toBe(true);
    expect(isProxiedPath("/api/auth/get-session")).toBe(true);
    expect(isProxiedPath("/api/auth/sign-in/email")).toBe(true);
    expect(isProxiedPath("/rpc")).toBe(true);
    expect(isProxiedPath("/rpc/healthCheck")).toBe(true);
    expect(isProxiedPath("/webhooks")).toBe(true);
    expect(isProxiedPath("/webhooks/github")).toBe(true);
    expect(isProxiedPath("/webhooks/cloudflare")).toBe(true);
    expect(isProxiedPath("/approvals")).toBe(true);
    expect(isProxiedPath("/approvals/test-token-123")).toBe(true);
  });

  it("does not match unrelated or prefix-collision paths", () => {
    expect(isProxiedPath("/")).toBe(false);
    expect(isProxiedPath("/dashboard")).toBe(false);
    expect(isProxiedPath("/api/authentication")).toBe(false);
    expect(isProxiedPath("/rpcs/healthCheck")).toBe(false);
    expect(isProxiedPath("/webhook")).toBe(false);
    expect(isProxiedPath("/webhooks-other")).toBe(false);
    expect(isProxiedPath("/approval")).toBe(false);
    expect(isProxiedPath("/approvals-other")).toBe(false);
  });
});

describe("proxyToServer", () => {
  it("forwards request method, query, body, cookies, origin, and preserves multiple set-cookie headers via URL fallback", async () => {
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

  it("prefers the Cloudflare Service Binding over VITE_SERVER_URL and preserves headers, raw body, cookies, and status", async () => {
    let fallbackCalled = false;
    let capturedRequest: Request | undefined;
    let capturedBody = "";

    const fakeFetch: typeof fetch = async () => {
      fallbackCalled = true;
      return new Response(null, { status: 500 });
    };

    const fakeBinding: ServiceFetcher = {
      async fetch(input) {
        capturedRequest = input instanceof Request ? input : new Request(input);
        capturedBody = await capturedRequest.text();
        const headers = new Headers({ "content-type": "application/json" });
        headers.append("set-cookie", "better-auth.session_token=binding-tok; Path=/; HttpOnly");
        return new Response(JSON.stringify({ via: "binding" }), {
          status: 201,
          headers,
        });
      },
    };

    const payload = JSON.stringify({ action: "opened", number: 42 });
    const request = new Request("https://juryrigg.example.test/rpc/incidents.list?limit=10", {
      method: "POST",
      headers: {
        origin: "https://juryrigg.example.test",
        cookie: "session=abc",
        "content-type": "application/json",
      },
      body: payload,
    });

    const response = await proxyToServer(
      request,
      { apiBinding: fakeBinding, serverUrl: "http://localhost:3000" },
      fakeFetch,
    );

    expect(fallbackCalled).toBe(false);
    expect(capturedRequest?.url).toBe("https://juryrigg.example.test/rpc/incidents.list?limit=10");
    expect(capturedRequest?.method).toBe("POST");
    expect(capturedRequest?.headers.get("origin")).toBe("https://juryrigg.example.test");
    expect(capturedRequest?.headers.get("cookie")).toBe("session=abc");
    expect(capturedRequest?.headers.get("x-forwarded-host")).toBe("juryrigg.example.test");
    expect(capturedRequest?.headers.get("x-forwarded-proto")).toBe("https");
    expect(capturedBody).toBe(payload);

    expect(response.status).toBe(201);
    expect(response.headers.getSetCookie()).toEqual([
      "better-auth.session_token=binding-tok; Path=/; HttpOnly",
    ]);
    expect(await response.json()).toEqual({ via: "binding" });
  });

  it("proxies /webhooks/* via Service Binding preserving webhook signature headers and raw body without requiring Origin", async () => {
    let capturedRequest: Request | undefined;
    let capturedBody = "";

    const fakeBinding: ServiceFetcher = {
      async fetch(input) {
        capturedRequest = input instanceof Request ? input : new Request(input);
        capturedBody = await capturedRequest.text();
        return new Response(JSON.stringify({ accepted: true }), {
          status: 202,
          headers: { "content-type": "application/json" },
        });
      },
    };

    const rawBody = '{"zen":"Keep it logically awesome."}';
    const request = new Request("https://juryrigg.example.test/webhooks/github", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-github-event": "check_run",
        "x-github-delivery": "test-delivery-1",
        "x-hub-signature-256": "sha256=deadbeef",
      },
      body: rawBody,
    });

    const response = await proxyToServer(request, { apiBinding: fakeBinding });

    expect(capturedRequest?.url).toBe("https://juryrigg.example.test/webhooks/github");
    expect(capturedRequest?.headers.get("origin")).toBeNull();
    expect(capturedRequest?.headers.get("x-hub-signature-256")).toBe("sha256=deadbeef");
    expect(capturedRequest?.headers.get("x-github-event")).toBe("check_run");
    expect(capturedRequest?.headers.get("x-github-delivery")).toBe("test-delivery-1");
    expect(capturedBody).toBe(rawBody);
    expect(response.status).toBe(202);
  });

  it("proxies /approvals/* POST via Service Binding without Origin header", async () => {
    let capturedRequest: Request | undefined;
    let capturedBody = "";

    const fakeBinding: ServiceFetcher = {
      async fetch(input) {
        capturedRequest = input instanceof Request ? input : new Request(input);
        capturedBody = await capturedRequest.text();
        return new Response("<html>Approved</html>", {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      },
    };

    const request = new Request("https://juryrigg.example.test/approvals/test-hmac-token", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "confirm=yes",
    });

    const response = await proxyToServer(request, { apiBinding: fakeBinding });

    expect(capturedRequest?.url).toBe("https://juryrigg.example.test/approvals/test-hmac-token");
    expect(capturedRequest?.headers.get("origin")).toBeNull();
    expect(capturedBody).toBe("confirm=yes");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("<html>Approved</html>");
  });

  it("returns 503 when neither Service Binding nor fallback serverUrl is configured", async () => {
    const request = new Request("https://juryrigg.example.test/rpc/healthCheck");
    const response = await proxyToServer(request, {});

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
