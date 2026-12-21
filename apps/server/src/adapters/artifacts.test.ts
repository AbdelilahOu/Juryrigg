import { log } from "evlog";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  ArtifactsAdapterError,
  buildGitHubImportUrl,
  createArtifactsReaderAdapter,
  formatArtifactsRepoName,
  parseArtifactsRepoName,
  type ArtifactsImportParams,
  type ArtifactsReadOnlyBinding,
} from "./artifacts";

function createArtifactsError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.name = "ArtifactsError";
  err.code = code;
  return err;
}

function createFakeImportResult(name: string) {
  return {
    id: `repo-${name}`,
    name,
    description: null,
    defaultBranch: "main",
    remote: `https://artifacts.example.test/ns/${name}.git`,
    token: "art_initial_unused_token?expires=1893456000",
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Cloudflare Artifacts helper utilities", () => {
  it("formats and parses Artifacts repo names cleanly", () => {
    expect(formatArtifactsRepoName({ owner: "acme", repo: "checkout", ref: "main" })).toBe(
      "acme--checkout",
    );
    expect(parseArtifactsRepoName("acme--checkout")).toEqual({ owner: "acme", repo: "checkout" });
    expect(parseArtifactsRepoName("acme--my--service")).toEqual({
      owner: "acme",
      repo: "my--service",
    });
    expect(parseArtifactsRepoName("missing-separator")).toBeNull();
    expect(parseArtifactsRepoName("--no-owner")).toBeNull();
    expect(parseArtifactsRepoName("no-repo--")).toBeNull();
  });

  it("builds public and authenticated GitHub import URLs", () => {
    expect(buildGitHubImportUrl("acme", "checkout")).toBe("https://github.com/acme/checkout.git");
    expect(buildGitHubImportUrl("acme", "checkout", "   ")).toBe(
      "https://github.com/acme/checkout.git",
    );
    expect(buildGitHubImportUrl("acme", "private-repo", "ghp_testToken123")).toBe(
      "https://x-access-token:ghp_testToken123@github.com/acme/private-repo.git",
    );
  });
});

describe("Cloudflare Artifacts reader adapter", () => {
  it("auto-imports on NOT_FOUND, reads file, and disposes repo handle", async () => {
    let imported = false;
    let disposed = false;
    const importCalls: ArtifactsImportParams[] = [];

    const binding: ArtifactsReadOnlyBinding = {
      async get(name) {
        expect(name).toBe("acme--checkout");
        if (!imported) {
          throw createArtifactsError("NOT_FOUND", "Repository not found");
        }
        return {
          async readFile({ ref, path }) {
            if (ref === "main" && path === "src/checkout.ts") {
              return new Blob(["export const total = 42;"]);
            }
            return null;
          },
          [Symbol.dispose]() {
            disposed = true;
          },
        };
      },
      async import(params) {
        importCalls.push(params);
        imported = true;
        return createFakeImportResult(params.target.name);
      },
    };

    const adapter = createArtifactsReaderAdapter(binding);
    const content = await adapter.readFile(
      { owner: "acme", repo: "checkout", ref: "main" },
      "src/checkout.ts",
    );

    expect(content).toBe("export const total = 42;");
    expect(disposed).toBe(true);
    expect(importCalls).toEqual([
      {
        source: {
          url: "https://github.com/acme/checkout.git",
        },
        target: {
          name: "acme--checkout",
        },
      },
    ]);
  });

  it("handles ALREADY_EXISTS race cleanly when another worker imports concurrently", async () => {
    let getCalls = 0;
    let disposed = false;

    const binding: ArtifactsReadOnlyBinding = {
      async get() {
        getCalls += 1;
        if (getCalls === 1) {
          throw createArtifactsError("NOT_FOUND", "Repository not found");
        }
        return {
          async readFile() {
            return new Blob(["export const raced = true;"]);
          },
          [Symbol.dispose]() {
            disposed = true;
          },
        };
      },
      async import() {
        throw createArtifactsError("ALREADY_EXISTS", "Repository already exists");
      },
    };

    const adapter = createArtifactsReaderAdapter(binding);
    const content = await adapter.readFile(
      { owner: "acme", repo: "checkout", ref: "abc1234" },
      "src/index.ts",
    );

    expect(content).toBe("export const raced = true;");
    expect(getCalls).toBe(2);
    expect(disposed).toBe(true);
  });

  it("retries IMPORT_IN_PROGRESS with bounded backoff until repository is ready", async () => {
    let getCalls = 0;
    const sleptMs: number[] = [];

    const binding: ArtifactsReadOnlyBinding = {
      async get() {
        getCalls += 1;
        if (getCalls === 1) {
          throw createArtifactsError("NOT_FOUND", "Repository not found");
        }
        if (getCalls <= 3) {
          throw createArtifactsError("IMPORT_IN_PROGRESS", "Repository is still importing");
        }
        return {
          async readFile() {
            return new Blob(["export const ready = true;"]);
          },
        };
      },
      async import(params) {
        return createFakeImportResult(params.target.name);
      },
    };

    const adapter = createArtifactsReaderAdapter(binding, {
      maxImportPollAttempts: 4,
      importPollDelayMs: 100,
      sleep: async (ms) => {
        sleptMs.push(ms);
      },
    });

    const content = await adapter.readFile(
      { owner: "acme", repo: "checkout", ref: "main" },
      "src/app.ts",
    );

    expect(content).toBe("export const ready = true;");
    expect(getCalls).toBe(4);
    expect(sleptMs).toEqual([100, 200]);
  });

  it("throws retryable IMPORT_IN_PROGRESS error when import does not finish within bounded retries", async () => {
    const sleptMs: number[] = [];

    const binding: ArtifactsReadOnlyBinding = {
      async get() {
        throw createArtifactsError("IMPORT_IN_PROGRESS", "Repository is still importing");
      },
      async import() {
        throw new Error("should not call import when already importing");
      },
    };

    const adapter = createArtifactsReaderAdapter(binding, {
      maxImportPollAttempts: 3,
      importPollDelayMs: 50,
      sleep: async (ms) => {
        sleptMs.push(ms);
      },
    });

    await expect(
      adapter.readFile({ owner: "acme", repo: "checkout", ref: "main" }, "src/app.ts"),
    ).rejects.toMatchObject({
      name: "ArtifactsAdapterError",
      code: "IMPORT_IN_PROGRESS",
      artifactsCode: "IMPORT_IN_PROGRESS",
    });
    expect(sleptMs).toEqual([50, 100, 150]);
  });

  it("passes GITHUB_TOKEN for private repo imports and never leaks token in logs or errors", async () => {
    const secretToken = "github_pat_SUPER_SECRET_TEST_TOKEN_987654321";
    const infoSpy = vi.spyOn(log, "info").mockImplementation(() => {});
    const errorSpy = vi.spyOn(log, "error").mockImplementation(() => {});
    const importCalls: ArtifactsImportParams[] = [];

    const binding: ArtifactsReadOnlyBinding = {
      async get() {
        throw createArtifactsError("NOT_FOUND", "Repository not found");
      },
      async import(params) {
        importCalls.push(params);
        throw createArtifactsError(
          "REMOTE_AUTH_REQUIRED",
          `Failed cloning ${params.source.url} with token ${secretToken}`,
        );
      },
    };

    const adapter = createArtifactsReaderAdapter(binding, {
      githubToken: secretToken,
    });

    let caughtError: unknown;
    try {
      await adapter.readFile({ owner: "acme", repo: "private-app", ref: "main" }, "src/secret.ts");
    } catch (error) {
      caughtError = error;
    }

    expect(importCalls).toHaveLength(1);
    expect(importCalls[0]?.source.url).toBe(
      `https://x-access-token:${secretToken}@github.com/acme/private-app.git`,
    );

    expect(caughtError).toBeInstanceOf(ArtifactsAdapterError);
    expect(caughtError).toMatchObject({
      code: "IMPORT_FAILED",
      artifactsCode: "REMOTE_AUTH_REQUIRED",
    });

    const serializedError = JSON.stringify({
      message: (caughtError as Error).message,
      cause: (caughtError as Error).cause,
    });
    expect(serializedError).not.toContain(secretToken);

    const allLogPayloads = JSON.stringify([...infoSpy.mock.calls, ...errorSpy.mock.calls]);
    expect(allLogPayloads).not.toContain(secretToken);
  });

  it("returns null on NOT_FOUND when binding does not expose import()", async () => {
    const binding: ArtifactsReadOnlyBinding = {
      async get() {
        throw createArtifactsError("NOT_FOUND", "Repository not found");
      },
    };

    const adapter = createArtifactsReaderAdapter(binding);
    expect(
      await adapter.readFile({ owner: "acme", repo: "missing", ref: "main" }, "src/index.ts"),
    ).toBeNull();
  });

  it("falls back to GitHub Contents raw API when repo.readFile returns null for a PR commit and never logs tokens", async () => {
    const secretToken = "ghp_pr_branch_fallback_secret_123456";
    const infoSpy = vi.spyOn(log, "info").mockImplementation(() => {});
    const errorSpy = vi.spyOn(log, "error").mockImplementation(() => {});
    let disposed = false;
    const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];

    const binding: ArtifactsReadOnlyBinding = {
      async get() {
        return {
          async readFile() {
            return null;
          },
          [Symbol.dispose]() {
            disposed = true;
          },
        };
      },
    };

    const fetchMock: typeof fetch = async (input, init) => {
      fetchCalls.push({ url: String(input), init });
      return new Response("export const fromPrBranch = true;\n", { status: 200 });
    };

    const adapter = createArtifactsReaderAdapter(binding, {
      githubToken: secretToken,
      fetchImpl: fetchMock,
    });

    const content = await adapter.readFile(
      { owner: "acme", repo: "checkout", ref: "pr-branch-sha-999" },
      "apps/server/src/index.ts",
    );

    expect(content).toBe("export const fromPrBranch = true;\n");
    expect(disposed).toBe(true);
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0]?.url).toBe(
      "https://api.github.com/repos/acme/checkout/contents/apps/server/src/index.ts?ref=pr-branch-sha-999",
    );
    expect(fetchCalls[0]?.init?.method).toBe("GET");
    expect(fetchCalls[0]?.init?.headers).toEqual({
      Authorization: `Bearer ${secretToken}`,
      Accept: "application/vnd.github.raw+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "Juryrigg",
    });

    const allLogPayloads = JSON.stringify([...infoSpy.mock.calls, ...errorSpy.mock.calls]);
    expect(allLogPayloads).not.toContain(secretToken);
  });

  it("falls back to GitHub Contents raw API when repo.readFile throws NOT_FOUND", async () => {
    const secretToken = "ghp_pr_branch_not_found_secret_654321";
    const fetchCalls: string[] = [];

    const binding: ArtifactsReadOnlyBinding = {
      async get() {
        return {
          async readFile() {
            throw createArtifactsError("NOT_FOUND", "Ref not found in mirror");
          },
        };
      },
    };

    const adapter = createArtifactsReaderAdapter(binding, {
      githubToken: secretToken,
      fetchImpl: async (input) => {
        fetchCalls.push(String(input));
        return new Response("export const recovered = 1;", { status: 200 });
      },
    });

    const content = await adapter.readFile(
      { owner: "acme", repo: "checkout", ref: "feat/pr-ref" },
      "src/handler.ts",
    );

    expect(content).toBe("export const recovered = 1;");
    expect(fetchCalls).toEqual([
      "https://api.github.com/repos/acme/checkout/contents/src/handler.ts?ref=feat%2Fpr-ref",
    ]);
  });

  it("fails soft on GitHub Contents API 404 or network error and skips fallback when githubToken is absent", async () => {
    let fetchCalled = false;
    const binding: ArtifactsReadOnlyBinding = {
      async get() {
        return {
          async readFile() {
            return null;
          },
        };
      },
    };

    const noTokenAdapter = createArtifactsReaderAdapter(binding, {
      fetchImpl: async () => {
        fetchCalled = true;
        return new Response("should not be called", { status: 200 });
      },
    });
    expect(
      await noTokenAdapter.readFile(
        { owner: "acme", repo: "checkout", ref: "pr-sha" },
        "src/missing.ts",
      ),
    ).toBeNull();
    expect(fetchCalled).toBe(false);

    const notFoundFallbackAdapter = createArtifactsReaderAdapter(binding, {
      githubToken: "ghp_test_404_token",
      fetchImpl: async () => new Response("Not Found", { status: 404 }),
    });
    expect(
      await notFoundFallbackAdapter.readFile(
        { owner: "acme", repo: "checkout", ref: "pr-sha" },
        "src/missing.ts",
      ),
    ).toBeNull();

    const networkErrorFallbackAdapter = createArtifactsReaderAdapter(binding, {
      githubToken: "ghp_test_net_token",
      fetchImpl: async () => {
        throw new Error("network down");
      },
    });
    expect(
      await networkErrorFallbackAdapter.readFile(
        { owner: "acme", repo: "checkout", ref: "pr-sha" },
        "src/missing.ts",
      ),
    ).toBeNull();
  });

  it("resolves monorepo paths via GitHub Git Trees API, caches per ref/repo, disambiguates scope hints, and fails closed on ambiguity", async () => {
    const secretToken = "ghp_tree_lookup_secret_token_999999";
    const infoSpy = vi.spyOn(log, "info").mockImplementation(() => {});
    const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];

    const binding: ArtifactsReadOnlyBinding = {
      async get() {
        return {
          async readFile() {
            return null;
          },
        };
      },
    };

    const fetchMock: typeof fetch = async (input, init) => {
      fetchCalls.push({ url: String(input), init });
      return new Response(
        JSON.stringify({
          sha: "tree-sha-1",
          tree: [
            { path: "apps/server", type: "tree" },
            { path: "apps/server/src/index.ts", type: "blob" },
            { path: "apps/web/src/index.ts", type: "blob" },
            { path: "packages/shared/src/utils.ts", type: "blob" },
          ],
          truncated: false,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const adapter = createArtifactsReaderAdapter(binding, {
      githubToken: secretToken,
      fetchImpl: fetchMock,
    });
    const repoRef = { owner: "acme", repo: "monorepo", ref: "pr-commit-sha" };

    // Single unique match
    expect(await adapter.resolvePath?.(repoRef, "src/utils.ts")).toBe(
      "packages/shared/src/utils.ts",
    );

    // Multi-match disambiguated by Scope failed .../server (hits in-memory cache!)
    expect(
      await adapter.resolvePath?.(repoRef, "src/index.ts", {
        errorText: 'Scope failed .../server\nsrc/index.ts:61:20: ERROR: Expected ")"',
      }),
    ).toBe("apps/server/src/index.ts");

    // Ambiguous multi-match without scope hints -> fail closed (null)
    expect(
      await adapter.resolvePath?.(repoRef, "src/index.ts", {
        errorText: "Unexpected token in src/index.ts",
      }),
    ).toBeNull();

    // Only 1 GitHub Git Trees API call was made for all 3 resolutions on the same repoRef
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0]?.url).toBe(
      "https://api.github.com/repos/acme/monorepo/git/trees/pr-commit-sha?recursive=1",
    );
    expect(fetchCalls[0]?.init?.headers).toEqual({
      Authorization: `Bearer ${secretToken}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "Juryrigg",
    });

    const allLogs = JSON.stringify(infoSpy.mock.calls);
    expect(allLogs).not.toContain(secretToken);
  });

  it("queries GitHub Git Trees API without Authorization when githubToken is absent and fails soft on errors", async () => {
    const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
    const binding: ArtifactsReadOnlyBinding = {
      async get() {
        return {
          async readFile() {
            return null;
          },
        };
      },
    };

    const publicAdapter = createArtifactsReaderAdapter(binding, {
      fetchImpl: async (input, init) => {
        fetchCalls.push({ url: String(input), init });
        return new Response(
          JSON.stringify({
            tree: [{ path: "apps/server/src/index.ts", type: "blob" }],
          }),
          { status: 200 },
        );
      },
    });

    expect(
      await publicAdapter.resolvePath?.(
        { owner: "acme", repo: "public-repo", ref: "main" },
        "src/index.ts",
      ),
    ).toBe("apps/server/src/index.ts");
    expect(fetchCalls).toHaveLength(1);
    expect(new Headers(fetchCalls[0]?.init?.headers).get("authorization")).toBeNull();

    const failingAdapter = createArtifactsReaderAdapter(binding, {
      githubToken: "ghp_fail_soft_tree_token",
      fetchImpl: async () => new Response("Not Found", { status: 404 }),
    });
    expect(
      await failingAdapter.resolvePath?.(
        { owner: "acme", repo: "missing", ref: "main" },
        "src/index.ts",
      ),
    ).toBeNull();
  });
});
