import { log } from "evlog";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { ArtifactsImportParams } from "./artifacts";
import {
  ArtifactsWorkspaceError,
  createArtifactsWorkspaceAdapter,
  type ArtifactsWorkspaceBinding,
  type ArtifactsWorkspaceRepoHandle,
} from "./artifacts-workspace";

afterEach(() => {
  vi.restoreAllMocks();
});

function createArtifactsError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.name = "ArtifactsError";
  err.code = code;
  return err;
}

describe("Cloudflare Artifacts workspace adapter", () => {
  it("throws ARTIFACTS_UNCONFIGURED when binding is null or undefined", async () => {
    const adapter = createArtifactsWorkspaceAdapter(undefined);

    await expect(
      adapter.createShallowFork({
        sourceRepoName: "acme--demo",
        targetRepoName: "acme--demo--inc-1",
      }),
    ).rejects.toMatchObject({
      name: "ArtifactsWorkspaceError",
      code: "ARTIFACTS_UNCONFIGURED",
    });

    await expect(adapter.mintWriteToken({ repoName: "acme--demo--inc-1" })).rejects.toMatchObject({
      code: "ARTIFACTS_UNCONFIGURED",
    });

    await expect(
      adapter.deleteEphemeralRepo({ repoName: "acme--demo--inc-1" }),
    ).rejects.toMatchObject({
      code: "ARTIFACTS_UNCONFIGURED",
    });
  });

  it("creates a default-branch-only shallow fork and disposes the source handle", async () => {
    let disposed = false;
    const forkCalls: Array<{ name: string; opts: unknown }> = [];

    const repoHandle: ArtifactsWorkspaceRepoHandle = {
      async fork(name, opts) {
        forkCalls.push({ name, opts });
        return {
          id: "repo-fork-001",
          name,
          description: "Ephemeral patch fork",
          defaultBranch: "main",
          remote: "https://artifacts.example.test/ns/acme--demo--inc-1.git",
          token: "initial_unused_token?expires=1893456000",
        };
      },
      async createToken() {
        throw new Error("should not call createToken");
      },
      [Symbol.dispose]() {
        disposed = true;
      },
    };

    const binding: ArtifactsWorkspaceBinding = {
      async get(name) {
        expect(name).toBe("acme--demo");
        return repoHandle;
      },
      async delete() {
        return true;
      },
    };

    const adapter = createArtifactsWorkspaceAdapter(binding);
    const fork = await adapter.createShallowFork({
      sourceRepoName: "acme--demo",
      targetRepoName: "acme--demo--inc-1",
      description: "Ephemeral patch fork",
    });

    expect(fork).toEqual({
      id: "repo-fork-001",
      name: "acme--demo--inc-1",
      defaultBranch: "main",
      remote: "https://artifacts.example.test/ns/acme--demo--inc-1.git",
    });
    expect(forkCalls).toEqual([
      {
        name: "acme--demo--inc-1",
        opts: {
          description: "Ephemeral patch fork",
          readOnly: false,
          defaultBranchOnly: true,
        },
      },
    ]);
    expect(disposed).toBe(true);
  });

  it("mints a short-lived write token, validates TTL bounds, and disposes the handle", async () => {
    let disposed = false;
    const tokenCalls: Array<{ scope?: string; ttl?: number }> = [];

    const repoHandle: ArtifactsWorkspaceRepoHandle = {
      async fork() {
        throw new Error("should not call fork");
      },
      async createToken(scope, ttl) {
        tokenCalls.push({ scope, ttl });
        return {
          id: "tok-001",
          plaintext: "art_write_secret_test?expires=1893456300",
          scope: "write",
          expiresAt: "2030-01-01T00:05:00Z",
        };
      },
      [Symbol.dispose]() {
        disposed = true;
      },
    };

    const binding: ArtifactsWorkspaceBinding = {
      async get(name) {
        expect(name).toBe("acme--demo--inc-1");
        return repoHandle;
      },
      async delete() {
        return true;
      },
    };

    const adapter = createArtifactsWorkspaceAdapter(binding);

    await expect(
      adapter.mintWriteToken({ repoName: "acme--demo--inc-1", ttlSeconds: 30 }),
    ).rejects.toMatchObject({
      name: "ArtifactsWorkspaceError",
      code: "INVALID_TTL",
    });

    const token = await adapter.mintWriteToken({ repoName: "acme--demo--inc-1" });
    expect(token).toEqual({
      id: "tok-001",
      plaintext: "art_write_secret_test?expires=1893456300",
      scope: "write",
      expiresAt: "2030-01-01T00:05:00Z",
    });
    expect(tokenCalls).toEqual([{ scope: "write", ttl: 300 }]);
    expect(disposed).toBe(true);
  });

  it("deletes ephemeral repos idempotently and maps Artifacts error codes", async () => {
    let disposedOnError = false;
    const deletedNames: string[] = [];

    const binding: ArtifactsWorkspaceBinding = {
      async get(name) {
        if (name === "missing-repo") {
          throw createArtifactsError("NOT_FOUND", "Repo not found");
        }
        return {
          async fork() {
            throw createArtifactsError("ALREADY_EXISTS", "Target already exists");
          },
          async createToken() {
            throw createArtifactsError("FORK_IN_PROGRESS", "Fork still running");
          },
          [Symbol.dispose]() {
            disposedOnError = true;
          },
        };
      },
      async delete(name) {
        deletedNames.push(name);
        if (name === "already-gone") {
          throw createArtifactsError("NOT_FOUND", "Already deleted");
        }
        return true;
      },
    };

    const adapter = createArtifactsWorkspaceAdapter(binding);

    expect(await adapter.deleteEphemeralRepo({ repoName: "acme--demo--inc-1" })).toBe(true);
    expect(await adapter.deleteEphemeralRepo({ repoName: "already-gone" })).toBe(false);
    expect(deletedNames).toEqual(["acme--demo--inc-1", "already-gone"]);

    await expect(
      adapter.createShallowFork({
        sourceRepoName: "missing-repo",
        targetRepoName: "acme--demo--inc-2",
      }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      artifactsCode: "NOT_FOUND",
    });

    await expect(
      adapter.createShallowFork({
        sourceRepoName: "acme--demo",
        targetRepoName: "acme--demo--inc-2",
      }),
    ).rejects.toMatchObject({
      code: "ALREADY_EXISTS",
      artifactsCode: "ALREADY_EXISTS",
    });
    expect(disposedOnError).toBe(true);

    await expect(
      adapter.mintWriteToken({ repoName: "acme--demo--inc-2", ttlSeconds: 120 }),
    ).rejects.toBeInstanceOf(ArtifactsWorkspaceError);
    await expect(
      adapter.mintWriteToken({ repoName: "acme--demo--inc-2", ttlSeconds: 120 }),
    ).rejects.toMatchObject({
      code: "OPERATION_IN_PROGRESS",
      artifactsCode: "FORK_IN_PROGRESS",
    });
  });

  it("auto-imports missing baseline repo on NOT_FOUND before creating a shallow fork", async () => {
    let imported = false;
    let disposed = false;
    const importCalls: ArtifactsImportParams[] = [];

    const binding: ArtifactsWorkspaceBinding = {
      async get(name) {
        expect(name).toBe("acme--demo");
        if (!imported) {
          throw createArtifactsError("NOT_FOUND", "Baseline repo not found");
        }
        return {
          async fork(targetName) {
            return {
              id: "repo-fork-auto-001",
              name: targetName,
              description: null,
              defaultBranch: "main",
              remote: `https://artifacts.example.test/ns/${targetName}.git`,
              token: "initial_unused_token?expires=1893456000",
            };
          },
          async createToken() {
            throw new Error("should not call createToken");
          },
          [Symbol.dispose]() {
            disposed = true;
          },
        };
      },
      async import(params) {
        importCalls.push(params);
        imported = true;
        return {
          id: "repo-baseline-001",
          name: params.target.name,
          description: null,
          defaultBranch: "main",
          remote: `https://artifacts.example.test/ns/${params.target.name}.git`,
          token: "initial_import_token?expires=1893456000",
        };
      },
      async delete() {
        return true;
      },
    };

    const adapter = createArtifactsWorkspaceAdapter(binding, {
      githubToken: "ghp_workspaceSecretToken123",
    });

    const fork = await adapter.createShallowFork({
      sourceRepoName: "acme--demo",
      sourceRepo: {
        owner: "acme",
        repo: "demo",
        branch: "main",
      },
      targetRepoName: "acme--demo--inc-74",
    });

    expect(fork).toEqual({
      id: "repo-fork-auto-001",
      name: "acme--demo--inc-74",
      defaultBranch: "main",
      remote: "https://artifacts.example.test/ns/acme--demo--inc-74.git",
    });
    expect(disposed).toBe(true);
    expect(importCalls).toEqual([
      {
        source: {
          url: "https://x-access-token:ghp_workspaceSecretToken123@github.com/acme/demo.git",
          branch: "main",
        },
        target: {
          name: "acme--demo",
        },
      },
    ]);
  });

  it("handles ALREADY_EXISTS race and IMPORT_IN_PROGRESS retries before forking", async () => {
    let getCalls = 0;
    const sleptMs: number[] = [];

    const binding: ArtifactsWorkspaceBinding = {
      async get() {
        getCalls += 1;
        if (getCalls === 1) {
          throw createArtifactsError("NOT_FOUND", "Not found");
        }
        if (getCalls === 2) {
          throw createArtifactsError("IMPORT_IN_PROGRESS", "Still importing");
        }
        return {
          async fork(targetName) {
            return {
              id: "repo-fork-race-001",
              name: targetName,
              description: null,
              defaultBranch: "main",
              remote: `https://artifacts.example.test/ns/${targetName}.git`,
              token: "initial_unused_token?expires=1893456000",
            };
          },
          async createToken() {
            throw new Error("should not call createToken");
          },
        };
      },
      async import() {
        throw createArtifactsError("ALREADY_EXISTS", "Already exists");
      },
      async delete() {
        return true;
      },
    };

    const adapter = createArtifactsWorkspaceAdapter(binding, {
      maxImportPollAttempts: 3,
      importPollDelayMs: 25,
      sleep: async (ms) => {
        sleptMs.push(ms);
      },
    });

    const fork = await adapter.createShallowFork({
      sourceRepoName: "acme--demo",
      targetRepoName: "acme--demo--inc-race",
    });

    expect(fork.name).toBe("acme--demo--inc-race");
    expect(getCalls).toBe(3);
    expect(sleptMs).toEqual([25]);
  });

  it("maps exhausted IMPORT_IN_PROGRESS to OPERATION_IN_PROGRESS and never leaks GITHUB_TOKEN on import failure", async () => {
    const secretToken = "github_pat_WORKSPACE_SECRET_TOKEN_123456789";
    const infoSpy = vi.spyOn(log, "info").mockImplementation(() => {});
    const errorSpy = vi.spyOn(log, "error").mockImplementation(() => {});

    const stillImportingBinding: ArtifactsWorkspaceBinding = {
      async get() {
        throw createArtifactsError("IMPORT_IN_PROGRESS", "Still importing");
      },
      async import() {
        throw new Error("should not call import");
      },
      async delete() {
        return true;
      },
    };

    const stillImportingAdapter = createArtifactsWorkspaceAdapter(stillImportingBinding, {
      maxImportPollAttempts: 2,
      importPollDelayMs: 10,
      sleep: async () => {},
    });

    await expect(
      stillImportingAdapter.createShallowFork({
        sourceRepoName: "acme--demo",
        targetRepoName: "acme--demo--inc-slow",
      }),
    ).rejects.toMatchObject({
      name: "ArtifactsWorkspaceError",
      code: "OPERATION_IN_PROGRESS",
      artifactsCode: "IMPORT_IN_PROGRESS",
    });

    const failingImportBinding: ArtifactsWorkspaceBinding = {
      async get() {
        throw createArtifactsError("NOT_FOUND", "Not found");
      },
      async import(params) {
        throw createArtifactsError(
          "REMOTE_AUTH_REQUIRED",
          `Auth failed for ${params.source.url} (${secretToken})`,
        );
      },
      async delete() {
        return true;
      },
    };

    const failingAdapter = createArtifactsWorkspaceAdapter(failingImportBinding, {
      githubToken: secretToken,
    });

    let caught: unknown;
    try {
      await failingAdapter.createShallowFork({
        sourceRepoName: "acme--private-repo",
        targetRepoName: "acme--private-repo--inc-1",
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ArtifactsWorkspaceError);
    expect(caught).toMatchObject({
      code: "ARTIFACTS_OPERATION_FAILED",
      artifactsCode: "REMOTE_AUTH_REQUIRED",
    });
    expect((caught as Error).message).not.toContain(secretToken);

    const allLogs = JSON.stringify([...infoSpy.mock.calls, ...errorSpy.mock.calls]);
    expect(allLogs).not.toContain(secretToken);
  });

  it("recovers from stale ephemeral fork ALREADY_EXISTS by deleting and retrying fork once", async () => {
    let forkAttempts = 0;
    let disposed = false;
    const deletedNames: string[] = [];

    const binding: ArtifactsWorkspaceBinding = {
      async get(name) {
        expect(name).toBe("acme--demo");
        return {
          async fork(targetName, opts) {
            forkAttempts += 1;
            if (forkAttempts === 1) {
              throw createArtifactsError("ALREADY_EXISTS", "Stale ephemeral repo exists");
            }
            expect(opts).toEqual({
              description: "Retry fork",
              readOnly: false,
              defaultBranchOnly: true,
            });
            return {
              id: "repo-fork-recovered-001",
              name: targetName,
              description: "Retry fork",
              defaultBranch: "main",
              remote: `https://artifacts.example.test/ns/${targetName}.git`,
              token: "initial_unused_token?expires=1893456000",
            };
          },
          async createToken() {
            throw new Error("should not call createToken");
          },
          [Symbol.dispose]() {
            disposed = true;
          },
        };
      },
      async delete(name) {
        deletedNames.push(name);
        return true;
      },
    };

    const adapter = createArtifactsWorkspaceAdapter(binding);
    const fork = await adapter.createShallowFork({
      sourceRepoName: "acme--demo",
      targetRepoName: "juryrigg-patch-acme-demo-inc-80",
      description: "Retry fork",
    });

    expect(fork).toEqual({
      id: "repo-fork-recovered-001",
      name: "juryrigg-patch-acme-demo-inc-80",
      defaultBranch: "main",
      remote: "https://artifacts.example.test/ns/juryrigg-patch-acme-demo-inc-80.git",
    });
    expect(forkAttempts).toBe(2);
    expect(deletedNames).toEqual(["juryrigg-patch-acme-demo-inc-80"]);
    expect(disposed).toBe(true);
  });

  it("still retries fork when stale ephemeral delete returns NOT_FOUND, and surfaces delete errors", async () => {
    let forkAttempts = 0;
    const bindingWithNotFoundDelete: ArtifactsWorkspaceBinding = {
      async get() {
        return {
          async fork(targetName) {
            forkAttempts += 1;
            if (forkAttempts === 1) {
              throw createArtifactsError("ALREADY_EXISTS", "Stale ephemeral repo exists");
            }
            return {
              id: "repo-fork-race-recovered",
              name: targetName,
              description: null,
              defaultBranch: "main",
              remote: `https://artifacts.example.test/ns/${targetName}.git`,
              token: "initial_unused_token?expires=1893456000",
            };
          },
          async createToken() {
            throw new Error("should not call createToken");
          },
        };
      },
      async delete() {
        throw createArtifactsError("NOT_FOUND", "Already gone");
      },
    };

    const raceAdapter = createArtifactsWorkspaceAdapter(bindingWithNotFoundDelete);
    const recovered = await raceAdapter.createShallowFork({
      sourceRepoName: "acme--demo",
      targetRepoName: "juryrigg-patch-acme-demo-inc-race",
    });
    expect(recovered.id).toBe("repo-fork-race-recovered");
    expect(forkAttempts).toBe(2);

    let failingDeleteForkAttempts = 0;
    const bindingWithFailingDelete: ArtifactsWorkspaceBinding = {
      async get() {
        return {
          async fork() {
            failingDeleteForkAttempts += 1;
            throw createArtifactsError("ALREADY_EXISTS", "Stale ephemeral repo exists");
          },
          async createToken() {
            throw new Error("should not call createToken");
          },
        };
      },
      async delete() {
        throw createArtifactsError("FORK_IN_PROGRESS", "Delete blocked");
      },
    };

    const failingAdapter = createArtifactsWorkspaceAdapter(bindingWithFailingDelete);
    await expect(
      failingAdapter.createShallowFork({
        sourceRepoName: "acme--demo",
        targetRepoName: "juryrigg-patch-acme-demo-inc-fail",
      }),
    ).rejects.toMatchObject({
      code: "OPERATION_IN_PROGRESS",
      artifactsCode: "FORK_IN_PROGRESS",
    });
    expect(failingDeleteForkAttempts).toBe(1);
  });
});
