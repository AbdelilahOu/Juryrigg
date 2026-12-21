import { describe, expect, it } from "vite-plus/test";

import type { ServiceFetcher } from "./api-binding";
import { enforceSsrSessionGuard, isProtectedRoute } from "./session-guard";

describe("isProtectedRoute", () => {
  it("matches /dashboard and nested dashboard routes", () => {
    expect(isProtectedRoute("/dashboard")).toBe(true);
    expect(isProtectedRoute("/dashboard/incidents")).toBe(true);
  });

  it("does not match public routes or prefix collisions", () => {
    expect(isProtectedRoute("/")).toBe(false);
    expect(isProtectedRoute("/login")).toBe(false);
    expect(isProtectedRoute("/dashboard-public")).toBe(false);
  });
});

describe("enforceSsrSessionGuard", () => {
  it("allows public routes without calling upstream", async () => {
    let called = false;
    const fakeFetch: typeof fetch = async () => {
      called = true;
      return new Response(null, { status: 200 });
    };

    const request = new Request("https://app.example.test/");
    const result = await enforceSsrSessionGuard(request, "https://api.example.test", fakeFetch);

    expect(result).toBeNull();
    expect(called).toBe(false);
  });

  it("redirects unauthenticated protected requests with no cookie to /login", async () => {
    let called = false;
    const fakeFetch: typeof fetch = async () => {
      called = true;
      return new Response(null, { status: 200 });
    };

    const request = new Request("https://app.example.test/dashboard");
    const result = await enforceSsrSessionGuard(request, "https://api.example.test", fakeFetch);

    expect(called).toBe(false);
    expect(result?.status).toBe(302);
    expect(result?.headers.get("location")).toBe("/login");
    expect(result?.headers.get("cache-control")).toBe("no-store");
  });

  it("redirects when upstream returns null session", async () => {
    const fakeFetch: typeof fetch = async () =>
      new Response(JSON.stringify(null), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    const request = new Request("https://app.example.test/dashboard", {
      headers: { cookie: "better-auth.session_token=expired-token" },
    });
    const result = await enforceSsrSessionGuard(request, "https://api.example.test", fakeFetch);

    expect(result?.status).toBe(302);
    expect(result?.headers.get("location")).toBe("/login");
  });

  it("allows protected route when upstream returns a valid session", async () => {
    let capturedCookie: string | null = null;
    const fakeFetch: typeof fetch = async (_input, init) => {
      capturedCookie = new Headers(init?.headers).get("cookie");
      return new Response(
        JSON.stringify({
          session: { id: "test-session-1" },
          user: { id: "test-user-1", email: "user@example.test" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const request = new Request("https://app.example.test/dashboard", {
      headers: { cookie: "better-auth.session_token=valid-token" },
    });
    const result = await enforceSsrSessionGuard(request, "https://api.example.test", fakeFetch);

    expect(capturedCookie).toBe("better-auth.session_token=valid-token");
    expect(result).toBeNull();
  });

  it("checks session via Cloudflare Service Binding when available", async () => {
    let fallbackCalled = false;
    let capturedUrl = "";
    let capturedCookie: string | null = null;

    const fakeFetch: typeof fetch = async () => {
      fallbackCalled = true;
      return new Response(null, { status: 500 });
    };

    const fakeBinding: ServiceFetcher = {
      async fetch(input) {
        const req = input instanceof Request ? input : new Request(input);
        capturedUrl = req.url;
        capturedCookie = req.headers.get("cookie");
        return new Response(
          JSON.stringify({
            session: { id: "test-session-binding" },
            user: { id: "test-user-binding", email: "user@example.test" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    };

    const request = new Request("https://juryrigg.example.test/dashboard/incidents", {
      headers: { cookie: "better-auth.session_token=binding-token" },
    });
    const result = await enforceSsrSessionGuard(
      request,
      { apiBinding: fakeBinding, serverUrl: "http://localhost:3000" },
      fakeFetch,
    );

    expect(fallbackCalled).toBe(false);
    expect(capturedUrl).toBe("https://juryrigg.example.test/api/auth/get-session");
    expect(capturedCookie).toBe("better-auth.session_token=binding-token");
    expect(result).toBeNull();
  });

  it("fails closed with 503 when upstream auth server errors", async () => {
    const fakeFetch: typeof fetch = async () => {
      throw new Error("network down");
    };

    const request = new Request("https://app.example.test/dashboard", {
      headers: { cookie: "better-auth.session_token=valid-token" },
    });
    const result = await enforceSsrSessionGuard(request, "https://api.example.test", fakeFetch);

    expect(result?.status).toBe(503);
    expect(result?.headers.get("cache-control")).toBe("no-store");
  });

  it("fails closed with 503 when neither Service Binding nor serverUrl is configured", async () => {
    const request = new Request("https://app.example.test/dashboard", {
      headers: { cookie: "better-auth.session_token=valid-token" },
    });
    const result = await enforceSsrSessionGuard(request, {});

    expect(result?.status).toBe(503);
    expect(result?.headers.get("cache-control")).toBe("no-store");
  });
});
