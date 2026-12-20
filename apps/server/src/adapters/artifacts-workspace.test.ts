import { describe, expect, it } from "vite-plus/test";

import {
  ArtifactsWorkspaceError,
  createArtifactsWorkspaceAdapter,
  type ArtifactsWorkspaceBinding,
  type ArtifactsWorkspaceRepoHandle,
} from "./artifacts-workspace";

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
});
