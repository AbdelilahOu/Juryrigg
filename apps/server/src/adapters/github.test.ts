import { describe, expect, it } from "vite-plus/test";

import {
  cleanGitHubActionsLog,
  createGitHubAdapter,
  extractFailedCheckLogExcerpt,
  GitHubAdapterError,
} from "./github";

const FAKE_TOKEN = "ghp_test_token_do_not_leak_000000";

describe("GitHub PR REST adapter", () => {
  it("creates a pull request with required GitHub API headers and returns parsed metadata", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchMock: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response(
        JSON.stringify({
          number: 42,
          html_url: "https://github.com/acme/demo/pull/42",
          url: "https://api.github.com/repos/acme/demo/pulls/42",
          state: "open",
          head: { ref: "juryrigg/fix-inc-1" },
          base: { ref: "main" },
        }),
        { status: 201, headers: { "content-type": "application/json" } },
      );
    };

    const adapter = createGitHubAdapter({
      token: FAKE_TOKEN,
      fetchImpl: fetchMock,
    });

    const pr = await adapter.createPullRequest({
      owner: "acme",
      repo: "demo",
      headBranch: "juryrigg/fix-inc-1",
      baseBranch: "main",
      title: "fix: guard null checkout payload",
      body: "Automated patch approved by oncall.",
    });

    expect(pr).toEqual({
      number: 42,
      htmlUrl: "https://github.com/acme/demo/pull/42",
      url: "https://api.github.com/repos/acme/demo/pulls/42",
      state: "open",
      headRef: "juryrigg/fix-inc-1",
      baseRef: "main",
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.github.com/repos/acme/demo/pulls");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(calls[0]?.init?.headers).toEqual({
      Authorization: `Bearer ${FAKE_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "Juryrigg",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      title: "fix: guard null checkout payload",
      body: "Automated patch approved by oncall.",
      head: "juryrigg/fix-inc-1",
      base: "main",
    });
  });

  it("posts a comment on a pull request", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchMock: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response(
        JSON.stringify({
          id: 9001,
          html_url: "https://github.com/acme/demo/pull/42#issuecomment-9001",
          url: "https://api.github.com/repos/acme/demo/issues/comments/9001",
        }),
        { status: 201, headers: { "content-type": "application/json" } },
      );
    };

    const adapter = createGitHubAdapter({
      token: FAKE_TOKEN,
      fetchImpl: fetchMock,
    });

    const comment = await adapter.commentOnPullRequest({
      owner: "acme",
      repo: "demo",
      prNumber: 42,
      body: "Verified root cause from trace `trace-test-1`.",
    });

    expect(comment).toEqual({
      id: 9001,
      htmlUrl: "https://github.com/acme/demo/pull/42#issuecomment-9001",
      url: "https://api.github.com/repos/acme/demo/issues/comments/9001",
    });
    expect(calls[0]?.url).toBe("https://api.github.com/repos/acme/demo/issues/42/comments");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      body: "Verified root cause from trace `trace-test-1`.",
    });
  });

  it("rejects protected or base headBranch values before calling fetch", async () => {
    let fetchCalled = false;
    const fetchMock: typeof fetch = async () => {
      fetchCalled = true;
      return new Response("{}", { status: 201 });
    };

    const adapter = createGitHubAdapter({
      token: FAKE_TOKEN,
      fetchImpl: fetchMock,
    });

    for (const [headBranch, baseBranch] of [
      ["main", "develop"],
      ["master", "develop"],
      ["refs/heads/main", "develop"],
      ["release/v1", "release/v1"],
    ] as const) {
      await expect(
        adapter.createPullRequest({
          owner: "acme",
          repo: "demo",
          headBranch,
          baseBranch,
          title: "fix: unsafe branch",
          body: "Should be blocked",
        }),
      ).rejects.toMatchObject({
        name: "GitHubAdapterError",
        code: "PROTECTED_BRANCH",
      });
    }

    expect(fetchCalled).toBe(false);
  });

  it("throws GITHUB_TOKEN_MISSING when token is empty or absent", async () => {
    const adapter = createGitHubAdapter({
      token: "",
      fetchImpl: async () => new Response("{}", { status: 200 }),
    });

    await expect(
      adapter.commentOnPullRequest({
        owner: "acme",
        repo: "demo",
        prNumber: 7,
        body: "Hello",
      }),
    ).rejects.toMatchObject({
      name: "GitHubAdapterError",
      code: "GITHUB_TOKEN_MISSING",
    });
  });

  it("wraps HTTP and network failures in GitHubAdapterError and redacts token", async () => {
    const httpFailAdapter = createGitHubAdapter({
      token: FAKE_TOKEN,
      fetchImpl: async () =>
        new Response(JSON.stringify({ message: `Bad credentials for ${FAKE_TOKEN}` }), {
          status: 401,
          headers: { "content-type": "application/json" },
        }),
    });

    let caughtHttp: unknown;
    try {
      await httpFailAdapter.createPullRequest({
        owner: "acme",
        repo: "demo",
        headBranch: "juryrigg/fix-2",
        baseBranch: "main",
        title: "fix: test",
        body: "body",
      });
    } catch (error) {
      caughtHttp = error;
    }

    expect(caughtHttp).toBeInstanceOf(GitHubAdapterError);
    const httpErr = caughtHttp as GitHubAdapterError;
    expect(httpErr.code).toBe("GITHUB_API_ERROR");
    expect(httpErr.status).toBe(401);
    expect(httpErr.message).not.toContain(FAKE_TOKEN);
    expect(httpErr.message).toContain("[REDACTED]");

    const netFailAdapter = createGitHubAdapter({
      token: FAKE_TOKEN,
      fetchImpl: async () => {
        throw new Error(`network reset using ${FAKE_TOKEN}`);
      },
    });

    let caughtNet: unknown;
    try {
      await netFailAdapter.commentOnPullRequest({
        owner: "acme",
        repo: "demo",
        prNumber: 1,
        body: "hi",
      });
    } catch (error) {
      caughtNet = error;
    }

    expect(caughtNet).toBeInstanceOf(GitHubAdapterError);
    const netErr = caughtNet as GitHubAdapterError;
    expect(netErr.code).toBe("GITHUB_NETWORK_ERROR");
    expect(netErr.message).not.toContain(FAKE_TOKEN);
    expect(netErr.message).toContain("[REDACTED]");
  });
});

describe("GitHub Actions failed check-run log fetcher", () => {
  it("fetches failed check run logs via 302 redirect without forwarding Authorization, strips ANSI/timestamps, and extracts error window without post-job cleanup", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const esc = String.fromCharCode(0x1b);
    const rawLog = [
      "2026-12-21T20:10:00.1234567Z ##[group]Run bun run build",
      "2026-12-21T20:10:01.0000000Z building apps/server...",
      `2026-12-21T20:10:02.4567890Z ${esc}[31msrc/checkout.ts(14,12): error TS2339: Property 'total' does not exist on type 'Order | undefined'.${esc}[0m`,
      "2026-12-21T20:10:02.5000000Z ##[error]Process completed with exit code 2.",
      "2026-12-21T20:10:03.0000000Z Post job cleanup.",
      "2026-12-21T20:10:03.1000000Z ##[group]Post Run actions/checkout@v4",
      "2026-12-21T20:10:04.0000000Z Cleaning up orphan processes",
    ].join("\n");

    const fetchMock: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push({ url, init });

      if (url.endsWith("/commits/deadbeef1234/check-runs?status=completed")) {
        return new Response(
          JSON.stringify({
            check_runs: [
              { id: 101, conclusion: "success" },
              { id: 202, conclusion: "failure" },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.endsWith("/actions/jobs/202/logs")) {
        expect(init?.redirect).toBe("manual");
        return new Response(null, {
          status: 302,
          headers: {
            location: "https://pipelines.actions.githubusercontent.test/signed-log?sig=abc",
          },
        });
      }

      if (url === "https://pipelines.actions.githubusercontent.test/signed-log?sig=abc") {
        const headers = new Headers(init?.headers);
        expect(headers.get("authorization")).toBeNull();
        return new Response(rawLog, { status: 200 });
      }

      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const adapter = createGitHubAdapter({
      token: FAKE_TOKEN,
      fetchImpl: fetchMock,
    });

    const excerpt = await adapter.fetchFailedCheckLogs({
      owner: "acme",
      repo: "demo",
      commitSha: "deadbeef1234",
    });

    expect(calls).toHaveLength(3);
    expect(calls[0]?.url).toBe(
      "https://api.github.com/repos/acme/demo/commits/deadbeef1234/check-runs?status=completed",
    );
    expect(calls[1]?.url).toBe("https://api.github.com/repos/acme/demo/actions/jobs/202/logs");
    expect(calls[2]?.url).toBe(
      "https://pipelines.actions.githubusercontent.test/signed-log?sig=abc",
    );

    expect(excerpt).not.toBeNull();
    expect(excerpt).toContain("src/checkout.ts(14,12): error TS2339");
    expect(excerpt).toContain("##[error]Process completed with exit code 2.");
    expect(excerpt).not.toContain(esc);
    expect(excerpt).not.toContain("2026-12-21T20:10:");
    expect(excerpt).not.toContain("Post job cleanup.");
    expect(excerpt).not.toContain("Post Run actions/checkout@v4");
    expect(excerpt).not.toContain("Cleaning up orphan processes");
  });

  it("matches timed_out check runs as failed runs", async () => {
    const fetchMock: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/check-runs?")) {
        return new Response(
          JSON.stringify({ check_runs: [{ id: 303, conclusion: "timed_out" }] }),
          { status: 200 },
        );
      }
      if (url.endsWith("/actions/jobs/303/logs")) {
        return new Response("2026-12-21T20:10:02Z TypeError: Cannot read properties of undefined", {
          status: 200,
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const adapter = createGitHubAdapter({ token: FAKE_TOKEN, fetchImpl: fetchMock });
    const excerpt = await adapter.fetchFailedCheckLogs({
      owner: "acme",
      repo: "demo",
      commitSha: "abc123",
    });

    expect(excerpt).toBe("TypeError: Cannot read properties of undefined");
  });

  it("does not truncate job logs at the runner setup 'Complete job name:' header", () => {
    const rawLog = [
      "2026-12-21T20:10:00.0000000Z Current runner version: '2.321.0'",
      "2026-12-21T20:10:00.1000000Z ##[group]Runner Image",
      "2026-12-21T20:10:00.2000000Z Image: ubuntu-24.04",
      "2026-12-21T20:10:00.3000000Z ##[endgroup]",
      "2026-12-21T20:10:00.4000000Z Complete job name: deploy",
      "2026-12-21T20:10:01.0000000Z ##[group]Run bun run build",
      '2026-12-21T20:10:02.0000000Z ✘ [ERROR] Expected ")" but found ";"',
      '2026-12-21T20:10:02.1000000Z ##[error]src/index.ts:61:20: ERROR: Expected ")" but found ";"',
      "2026-12-21T20:10:02.2000000Z ##[error]Process completed with exit code 1.",
      "2026-12-21T20:10:03.0000000Z Post job cleanup.",
      "2026-12-21T20:10:03.1000000Z ##[group]Post Run actions/checkout@v4",
      "2026-12-21T20:10:04.0000000Z Cleaning up orphan processes",
    ].join("\n");

    const excerpt = extractFailedCheckLogExcerpt(rawLog);
    expect(excerpt).not.toBeNull();
    expect(excerpt).toContain('##[error]src/index.ts:61:20: ERROR: Expected ")" but found ";"');
    expect(excerpt).toContain("##[error]Process completed with exit code 1.");
    expect(excerpt).not.toContain("Post job cleanup.");
    expect(excerpt).not.toContain("Post Run actions/checkout@v4");
    expect(excerpt).not.toContain("Cleaning up orphan processes");
  });

  it("falls back to last non-cleanup lines when no error marker matches and caps output at 8,000 chars", () => {
    const noMarkerLog = [
      "2026-12-21T20:10:00Z step 1 ok",
      "2026-12-21T20:10:01Z custom build script failed silently",
      "2026-12-21T20:10:02Z Post Checkout",
      "2026-12-21T20:10:03Z Cleaning up orphan processes",
    ].join("\n");

    const fallback = extractFailedCheckLogExcerpt(noMarkerLog);
    expect(fallback).toContain("custom build script failed silently");
    expect(fallback).not.toContain("Post Checkout");
    expect(fallback).not.toContain("Cleaning up orphan processes");

    const hugeErrorLog = [
      "SyntaxError: Unexpected token",
      ...Array.from({ length: 400 }, (_, i) => `context-line-${i}-${"x".repeat(40)}`),
      "##[error]Process completed with exit code 1.",
    ].join("\n");

    const capped = extractFailedCheckLogExcerpt(hugeErrorLog);
    expect(capped).not.toBeNull();
    expect(capped!.length).toBeLessThanOrEqual(8_000);
    expect(capped).toContain("##[error]Process completed with exit code 1.");

    const cleaned = cleanGitHubActionsLog(
      `2026-12-21T20:10:00.000Z ${String.fromCharCode(0x1b)}[32mhello${String.fromCharCode(0x1b)}[0m\r\n`,
    );
    expect(cleaned).toBe("hello\n");
  });

  it("fails soft (returns null) on missing token, no failed check runs, 403/404, or network errors", async () => {
    const noTokenAdapter = createGitHubAdapter({
      token: "",
      fetchImpl: async () => {
        throw new Error("should not call fetch");
      },
    });
    expect(
      await noTokenAdapter.fetchFailedCheckLogs({
        owner: "acme",
        repo: "demo",
        commitSha: "abc123",
      }),
    ).toBeNull();

    const noFailedRunAdapter = createGitHubAdapter({
      token: FAKE_TOKEN,
      fetchImpl: async () =>
        new Response(JSON.stringify({ check_runs: [{ id: 1, conclusion: "success" }] }), {
          status: 200,
        }),
    });
    expect(
      await noFailedRunAdapter.fetchFailedCheckLogs({
        owner: "acme",
        repo: "demo",
        commitSha: "abc123",
      }),
    ).toBeNull();

    const forbiddenAdapter = createGitHubAdapter({
      token: FAKE_TOKEN,
      fetchImpl: async () => new Response("Forbidden", { status: 403 }),
    });
    expect(
      await forbiddenAdapter.fetchFailedCheckLogs({
        owner: "acme",
        repo: "demo",
        commitSha: "abc123",
      }),
    ).toBeNull();

    const missingLogAdapter = createGitHubAdapter({
      token: FAKE_TOKEN,
      fetchImpl: async (input) => {
        if (String(input).includes("/check-runs?")) {
          return new Response(JSON.stringify({ check_runs: [{ id: 55, conclusion: "failure" }] }), {
            status: 200,
          });
        }
        return new Response("Not Found", { status: 404 });
      },
    });
    expect(
      await missingLogAdapter.fetchFailedCheckLogs({
        owner: "acme",
        repo: "demo",
        commitSha: "abc123",
      }),
    ).toBeNull();

    const networkErrorAdapter = createGitHubAdapter({
      token: FAKE_TOKEN,
      fetchImpl: async () => {
        throw new Error("ECONNRESET");
      },
    });
    expect(
      await networkErrorAdapter.fetchFailedCheckLogs({
        owner: "acme",
        repo: "demo",
        commitSha: "abc123",
      }),
    ).toBeNull();
  });
});

describe("GitHub pull request head branch lookup", () => {
  it("fetches GET /repos/{owner}/{repo}/pulls/{prNumber} and returns head.ref", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchMock: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response(
        JSON.stringify({
          number: 18,
          head: { ref: "feat/pr-monorepo-fix" },
          base: { ref: "main" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const adapter = createGitHubAdapter({
      token: FAKE_TOKEN,
      fetchImpl: fetchMock,
    });

    const headBranch = await adapter.getPullRequestHeadBranch({
      owner: "acme",
      repo: "demo",
      prNumber: 18,
    });

    expect(headBranch).toBe("feat/pr-monorepo-fix");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.github.com/repos/acme/demo/pulls/18");
    expect(calls[0]?.init?.method).toBe("GET");
    expect(calls[0]?.init?.headers).toEqual({
      Authorization: `Bearer ${FAKE_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "Juryrigg",
    });
  });

  it("fails soft (returns null) on missing token, invalid prNumber, HTTP error, missing head.ref, or network error", async () => {
    const noToken = createGitHubAdapter({
      token: "",
      fetchImpl: async () => {
        throw new Error("should not call fetch");
      },
    });
    expect(
      await noToken.getPullRequestHeadBranch({ owner: "acme", repo: "demo", prNumber: 18 }),
    ).toBeNull();

    const notFound = createGitHubAdapter({
      token: FAKE_TOKEN,
      fetchImpl: async () => new Response("Not Found", { status: 404 }),
    });
    expect(
      await notFound.getPullRequestHeadBranch({ owner: "acme", repo: "demo", prNumber: 0 }),
    ).toBeNull();
    expect(
      await notFound.getPullRequestHeadBranch({ owner: "acme", repo: "demo", prNumber: 999 }),
    ).toBeNull();

    const missingHead = createGitHubAdapter({
      token: FAKE_TOKEN,
      fetchImpl: async () =>
        new Response(JSON.stringify({ number: 18, head: {} }), { status: 200 }),
    });
    expect(
      await missingHead.getPullRequestHeadBranch({ owner: "acme", repo: "demo", prNumber: 18 }),
    ).toBeNull();

    const netErr = createGitHubAdapter({
      token: FAKE_TOKEN,
      fetchImpl: async () => {
        throw new Error("socket hang up");
      },
    });
    expect(
      await netErr.getPullRequestHeadBranch({ owner: "acme", repo: "demo", prNumber: 18 }),
    ).toBeNull();
  });
});

describe("GitHub adapter listAccessibleRepositories", () => {
  it("reports configuration status accurately and rejects listing when token is absent", async () => {
    const unconfigured = createGitHubAdapter({
      token: "   ",
      fetchImpl: async () => {
        throw new Error("should not call fetch");
      },
    });
    expect(unconfigured.isConfigured()).toBe(false);
    await expect(unconfigured.listAccessibleRepositories()).rejects.toMatchObject({
      name: "GitHubAdapterError",
      code: "GITHUB_TOKEN_MISSING",
    });

    const configured = createGitHubAdapter({ token: FAKE_TOKEN });
    expect(configured.isConfigured()).toBe(true);
  });

  it("lists accessible repositories, normalizes fields, and filters by query", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchMock: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response(
        JSON.stringify([
          {
            id: 101,
            name: "api-service",
            full_name: "acme-org/api-service",
            owner: { login: "acme-org" },
            default_branch: "refs/heads/main",
            private: true,
            description: "Cloudflare Worker API",
            html_url: "https://github.com/acme-org/api-service",
            language: "TypeScript",
            pushed_at: "2026-12-20T10:00:00Z",
          },
          {
            id: 102,
            name: "docs-site",
            full_name: "acme-org/docs-site",
            owner: { login: "acme-org" },
            default_branch: "production",
            private: false,
            description: "Public documentation",
            html_url: "https://github.com/acme-org/docs-site",
            language: "MDX",
            pushed_at: "2026-12-18T10:00:00Z",
          },
          { invalid: true },
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const adapter = createGitHubAdapter({
      token: FAKE_TOKEN,
      fetchImpl: fetchMock,
    });

    const all = await adapter.listAccessibleRepositories();
    expect(all).toEqual([
      {
        id: 101,
        name: "api-service",
        fullName: "acme-org/api-service",
        owner: "acme-org",
        defaultBranch: "main",
        private: true,
        description: "Cloudflare Worker API",
        htmlUrl: "https://github.com/acme-org/api-service",
        language: "TypeScript",
        pushedAt: "2026-12-20T10:00:00Z",
      },
      {
        id: 102,
        name: "docs-site",
        fullName: "acme-org/docs-site",
        owner: "acme-org",
        defaultBranch: "production",
        private: false,
        description: "Public documentation",
        htmlUrl: "https://github.com/acme-org/docs-site",
        language: "MDX",
        pushedAt: "2026-12-18T10:00:00Z",
      },
    ]);

    expect(calls[0]?.url).toBe(
      "https://api.github.com/user/repos?sort=pushed&direction=desc&per_page=100&affiliation=owner,collaborator,organization_member",
    );
    expect(calls[0]?.init?.method).toBe("GET");
    expect(calls[0]?.init?.headers).toEqual({
      Authorization: `Bearer ${FAKE_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "Juryrigg",
    });

    const filtered = await adapter.listAccessibleRepositories({ query: "docs" });
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.fullName).toBe("acme-org/docs-site");
  });

  it("sanitizes token from API errors and rejects non-array responses", async () => {
    const authFail = createGitHubAdapter({
      token: FAKE_TOKEN,
      fetchImpl: async () =>
        new Response(JSON.stringify({ message: `Bad credentials for ${FAKE_TOKEN}` }), {
          status: 401,
        }),
    });

    try {
      await authFail.listAccessibleRepositories();
      expect.unreachable("expected error");
    } catch (error) {
      expect(error).toBeInstanceOf(GitHubAdapterError);
      expect((error as GitHubAdapterError).code).toBe("GITHUB_API_ERROR");
      expect((error as GitHubAdapterError).message).not.toContain(FAKE_TOKEN);
      expect((error as GitHubAdapterError).message).toContain("[REDACTED]");
    }

    const nonArray = createGitHubAdapter({
      token: FAKE_TOKEN,
      fetchImpl: async () => new Response(JSON.stringify({ items: [] }), { status: 200 }),
    });
    await expect(nonArray.listAccessibleRepositories()).rejects.toMatchObject({
      code: "GITHUB_RESPONSE_INVALID",
    });
  });
});
