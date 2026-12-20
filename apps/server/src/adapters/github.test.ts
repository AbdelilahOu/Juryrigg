import { describe, expect, it } from "vite-plus/test";

import { createGitHubAdapter, GitHubAdapterError } from "./github";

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
