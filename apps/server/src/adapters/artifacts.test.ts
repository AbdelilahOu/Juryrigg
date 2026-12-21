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
});
