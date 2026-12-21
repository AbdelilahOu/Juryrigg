import * as isomorphicGit from "isomorphic-git";
import { describe, expect, it } from "vite-plus/test";

import {
  applyMinimalUnifiedDiff,
  createFetchHttpClient,
  createIsomorphicGitRuntime,
  createMemoryFs,
  GitRuntimeError,
  stripArtifactsTokenExpiry,
  type IsomorphicGitLike,
} from "./git-runtime";

const SAMPLE_DIFF = [
  "--- a/src/checkout.ts",
  "+++ b/src/checkout.ts",
  "@@ -1,3 +1,4 @@",
  " export function calcTotal(price: number) {",
  "-  return price;",
  "+  if (!Number.isFinite(price)) return 0;",
  "+  return price;",
  " }",
  "",
].join("\n");

describe("isomorphic-git in-Worker runtime", () => {
  it("strips ?expires= suffix from Artifacts write tokens", () => {
    expect(stripArtifactsTokenExpiry("art_tok_abc123?expires=1893456000")).toBe("art_tok_abc123");
    expect(stripArtifactsTokenExpiry("ghp_plain_token_456")).toBe("ghp_plain_token_456");
    expect(stripArtifactsTokenExpiry("  art_tok_xyz?expires=999  ")).toBe("art_tok_xyz");
  });

  it("supports real isomorphic-git init, add, commit, branch, and log on createMemoryFs", async () => {
    const fs = createMemoryFs();
    const dir = "/repo";
    await fs.promises.mkdir(`${dir}/src`, { recursive: true });
    await fs.promises.writeFile(
      `${dir}/src/checkout.ts`,
      "export function calcTotal(price: number) {\n  return price;\n}\n",
      "utf8",
    );

    await isomorphicGit.init({ fs, dir, defaultBranch: "main" });
    await isomorphicGit.add({ fs, dir, filepath: "src/checkout.ts" });
    const sha = await isomorphicGit.commit({
      fs,
      dir,
      message: "chore: initial commit",
      author: { name: "Test Bot", email: "bot@example.test" },
    });

    expect(sha).toMatch(/^[0-9a-f]{40}$/);

    const commits = await isomorphicGit.log({ fs, dir, depth: 5 });
    expect(commits).toHaveLength(1);
    expect(commits[0]?.commit.message.trim()).toBe("chore: initial commit");
    expect(fs.getTotalBytes()).toBeGreaterThan(0);
  });

  it("enforces maxTotalBytes limit in createMemoryFs", async () => {
    const fs = createMemoryFs({ maxTotalBytes: 16 });
    await fs.promises.writeFile("/small.txt", "12345678", "utf8");

    await expect(
      fs.promises.writeFile("/too-big.txt", "12345678901234567890", "utf8"),
    ).rejects.toMatchObject({
      name: "GitRuntimeError",
      code: "REPO_SIZE_LIMIT_EXCEEDED",
    });
  });

  it("forwards requests and streams response bodies in createFetchHttpClient", async () => {
    const received: Array<{ url: string; method?: string; bodyText: string }> = [];
    const fetchMock: typeof fetch = async (input, init) => {
      const bodyText =
        init?.body instanceof Uint8Array
          ? new TextDecoder().decode(init.body)
          : init?.body instanceof Blob
            ? await init.body.text()
            : "";
      received.push({ url: String(input), method: init?.method, bodyText });
      return new Response("001e# service=git-upload-pack\n0000", {
        status: 200,
        statusText: "OK",
        headers: { "Content-Type": "application/x-git-upload-pack-advertisement" },
      });
    };

    const http = createFetchHttpClient(fetchMock);
    async function* requestBody() {
      yield new TextEncoder().encode("want deadbeef");
    }

    const res = await http.request({
      url: "https://artifacts.example.test/ns/repo.git/git-upload-pack",
      method: "POST",
      headers: { "content-type": "application/x-git-upload-pack-request" },
      body: requestBody(),
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers?.["content-type"]).toBe("application/x-git-upload-pack-advertisement");
    expect(received[0]?.bodyText).toBe("want deadbeef");

    const chunks: Uint8Array[] = [];
    if (res.body) {
      for await (const chunk of res.body) {
        chunks.push(chunk);
      }
    }
    expect(new TextDecoder().decode(chunks[0])).toContain("service=git-upload-pack");
  });

  it("applies unified diffs and rejects unsafe paths in applyMinimalUnifiedDiff", async () => {
    const files = new Map<string, string>([
      ["src/checkout.ts", "export function calcTotal(price: number) {\n  return price;\n}\n"],
    ]);

    const result = await applyMinimalUnifiedDiff({
      unifiedDiff: SAMPLE_DIFF,
      fs: {
        async readFile(path) {
          return files.get(path) ?? null;
        },
        async writeFile(path, content) {
          files.set(path, content);
        },
        async deleteFile(path) {
          files.delete(path);
        },
      },
    });

    expect(result).toEqual({
      modifiedFiles: ["src/checkout.ts"],
      deletedFiles: [],
    });
    expect(files.get("src/checkout.ts")).toBe(
      "export function calcTotal(price: number) {\n  if (!Number.isFinite(price)) return 0;\n  return price;\n}\n",
    );

    const traversalDiff = [
      "--- a/../escape.ts",
      "+++ b/../escape.ts",
      "@@ -0,0 +1,1 @@",
      "+bad",
    ].join("\n");

    await expect(
      applyMinimalUnifiedDiff({
        unifiedDiff: traversalDiff,
        fs: {
          async readFile() {
            return "";
          },
          async writeFile() {},
          async deleteFile() {},
        },
      }),
    ).rejects.toMatchObject({
      name: "GitRuntimeError",
      code: "PATCH_APPLY_FAILED",
    });
  });

  it("shallow-clones, creates branch, applies diff, commits once, and pushes with stripped token", async () => {
    const cloneAuths: Array<{ username?: string; password?: string }> = [];
    const pushAuths: Array<{ username?: string; password?: string }> = [];
    const recorded: {
      cloneOpts?: Record<string, unknown>;
      branchOpts?: Record<string, unknown>;
      added: string[];
      removed: string[];
      commitCount: number;
      pushOpts?: Record<string, unknown>;
    } = {
      added: [],
      removed: [],
      commitCount: 0,
    };

    const mockGit: IsomorphicGitLike = {
      async clone(args) {
        recorded.cloneOpts = {
          url: args.url,
          ref: args.ref,
          depth: args.depth,
          singleBranch: args.singleBranch,
          noTags: args.noTags,
        };
        const auth = await args.onAuth?.(args.url, {});
        if (auth) {
          cloneAuths.push({ username: auth.username, password: auth.password });
        }
        const promises = (args.fs as ReturnType<typeof createMemoryFs>).promises;
        await promises.mkdir(`${args.dir}/src`, { recursive: true });
        await promises.writeFile(
          `${args.dir}/src/checkout.ts`,
          "export function calcTotal(price: number) {\n  return price;\n}\n",
          "utf8",
        );
      },
      async branch(args) {
        recorded.branchOpts = { ref: args.ref, checkout: args.checkout };
      },
      async add(args) {
        const paths = Array.isArray(args.filepath) ? args.filepath : [args.filepath];
        recorded.added.push(...paths);
      },
      async remove(args) {
        const paths = Array.isArray(args.filepath) ? args.filepath : [args.filepath];
        recorded.removed.push(...paths);
      },
      async commit() {
        recorded.commitCount += 1;
        return "a".repeat(40);
      },
      async push(args) {
        recorded.pushOpts = {
          remote: args.remote,
          ref: args.ref,
          remoteRef: args.remoteRef,
          force: args.force,
        };
        const auth = await args.onAuth?.(args.url ?? "", {});
        if (auth) {
          pushAuths.push({ username: auth.username, password: auth.password });
        }
        return { ok: true, error: null, refs: {} };
      },
    };

    const runtime = createIsomorphicGitRuntime({ gitClient: mockGit });
    const result = await runtime.applyPatchAndPush({
      remoteUrl: "https://artifacts.example.test/ns/acme--demo--inc-1.git",
      authToken: "art_secret_write_token?expires=1893456000",
      baseBranch: "main",
      targetBranch: "juryrigg/fix-inc-1",
      unifiedDiff: SAMPLE_DIFF,
      commitMessage: "fix: guard non-finite checkout price",
    });

    expect(result).toEqual({
      commitSha: "a".repeat(40),
      branch: "juryrigg/fix-inc-1",
      modifiedFiles: ["src/checkout.ts"],
      deletedFiles: [],
    });

    expect(recorded.cloneOpts).toEqual({
      url: "https://artifacts.example.test/ns/acme--demo--inc-1.git",
      ref: "main",
      depth: 1,
      singleBranch: true,
      noTags: true,
    });
    expect(recorded.branchOpts).toEqual({
      ref: "juryrigg/fix-inc-1",
      checkout: true,
    });
    expect(recorded.added).toEqual(["src/checkout.ts"]);
    expect(recorded.removed).toEqual([]);
    expect(recorded.commitCount).toBe(1);
    expect(recorded.pushOpts).toEqual({
      remote: "origin",
      ref: "juryrigg/fix-inc-1",
      remoteRef: "juryrigg/fix-inc-1",
      force: false,
    });
    expect(cloneAuths).toEqual([{ username: "x", password: "art_secret_write_token" }]);
    expect(pushAuths).toEqual([{ username: "x", password: "art_secret_write_token" }]);
  });

  it("supports an injected applyDiff callback and guards protected branches & token leakage", async () => {
    const secretToken = "art_super_secret_999?expires=1893456000";
    const runtime = createIsomorphicGitRuntime({
      gitClient: {
        async clone() {
          throw new Error(`HTTP 403 failed with ${secretToken} and art_super_secret_999`);
        },
        async branch() {},
        async add() {},
        async remove() {},
        async commit() {
          return "b".repeat(40);
        },
        async push() {
          return { ok: true, error: null, refs: {} };
        },
      },
    });

    await expect(
      runtime.applyPatchAndPush({
        remoteUrl: "https://artifacts.example.test/ns/repo.git",
        authToken: secretToken,
        baseBranch: "main",
        targetBranch: "main",
        unifiedDiff: SAMPLE_DIFF,
        commitMessage: "fix: blocked",
      }),
    ).rejects.toMatchObject({
      name: "GitRuntimeError",
      code: "PROTECTED_BRANCH",
    });

    await expect(
      runtime.applyPatchAndPush({
        remoteUrl: "https://artifacts.example.test/ns/repo.git",
        authToken: "",
        baseBranch: "main",
        targetBranch: "juryrigg/fix-2",
        unifiedDiff: SAMPLE_DIFF,
        commitMessage: "fix: missing token",
      }),
    ).rejects.toMatchObject({
      code: "AUTH_TOKEN_MISSING",
    });

    let caught: unknown;
    try {
      await runtime.applyPatchAndPush({
        remoteUrl: "https://artifacts.example.test/ns/repo.git",
        authToken: secretToken,
        baseBranch: "main",
        targetBranch: "juryrigg/fix-2",
        unifiedDiff: SAMPLE_DIFF,
        commitMessage: "fix: test redaction",
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(GitRuntimeError);
    const err = caught as GitRuntimeError;
    expect(err.code).toBe("GIT_OPERATION_FAILED");
    expect(err.message).not.toContain("art_super_secret_999");
    expect(err.message).toContain("[REDACTED]");
  });

  it("clones from Artifacts cloneUrl and pushes targetBranch to a separate GitHub pushUrl with pushToken", async () => {
    const cloneAuths: Array<{ username?: string; password?: string }> = [];
    const pushAuths: Array<{ username?: string; password?: string }> = [];
    const recorded: {
      cloneUrl?: string;
      pushOpts?: Record<string, unknown>;
    } = {};

    const mockGit: IsomorphicGitLike = {
      async clone(args) {
        recorded.cloneUrl = args.url;
        const auth = await args.onAuth?.(args.url, {});
        if (auth) {
          cloneAuths.push({ username: auth.username, password: auth.password });
        }
        const promises = (args.fs as ReturnType<typeof createMemoryFs>).promises;
        await promises.mkdir(`${args.dir}/src`, { recursive: true });
        await promises.writeFile(
          `${args.dir}/src/checkout.ts`,
          "export function calcTotal(price: number) {\n  return price;\n}\n",
          "utf8",
        );
      },
      async branch() {},
      async add() {},
      async remove() {},
      async commit() {
        return "c".repeat(40);
      },
      async push(args) {
        recorded.pushOpts = {
          url: args.url,
          remote: args.remote,
          ref: args.ref,
          remoteRef: args.remoteRef,
          force: args.force,
        };
        const auth = await args.onAuth?.(args.url ?? "", {});
        if (auth) {
          pushAuths.push({ username: auth.username, password: auth.password });
        }
        return { ok: true, error: null, refs: {} };
      },
    };

    const runtime = createIsomorphicGitRuntime({ gitClient: mockGit });
    const result = await runtime.applyPatchAndPush({
      remoteUrl: "https://artifacts.example.test/ns/acme--demo--inc-80.git",
      authToken: "art_clone_secret_80?expires=1893456000",
      pushUrl: "https://github.com/acme/demo.git",
      pushToken: "ghp_push_secret_token_80",
      baseBranch: "main",
      targetBranch: "juryrigg/fix-inc-80",
      unifiedDiff: SAMPLE_DIFF,
      commitMessage: "fix: push branch to github before opening PR",
    });

    expect(result).toEqual({
      commitSha: "c".repeat(40),
      branch: "juryrigg/fix-inc-80",
      modifiedFiles: ["src/checkout.ts"],
      deletedFiles: [],
    });
    expect(recorded.cloneUrl).toBe("https://artifacts.example.test/ns/acme--demo--inc-80.git");
    expect(recorded.pushOpts).toEqual({
      url: "https://github.com/acme/demo.git",
      remote: undefined,
      ref: "juryrigg/fix-inc-80",
      remoteRef: "juryrigg/fix-inc-80",
      force: false,
    });
    expect(cloneAuths).toEqual([{ username: "x", password: "art_clone_secret_80" }]);
    expect(pushAuths).toEqual([
      { username: "x-access-token", password: "ghp_push_secret_token_80" },
    ]);
  });

  it("redacts pushToken on push rejection or push error and rejects empty pushToken", async () => {
    const pushSecret = "ghp_super_secret_push_token_999";
    const cloneSecret = "art_clone_secret_999?expires=1893456000";

    const rejectedRuntime = createIsomorphicGitRuntime({
      gitClient: {
        async clone(args) {
          const promises = (args.fs as ReturnType<typeof createMemoryFs>).promises;
          await promises.mkdir(`${args.dir}/src`, { recursive: true });
          await promises.writeFile(
            `${args.dir}/src/checkout.ts`,
            "export function calcTotal(price: number) {\n  return price;\n}\n",
            "utf8",
          );
        },
        async branch() {},
        async add() {},
        async remove() {},
        async commit() {
          return "d".repeat(40);
        },
        async push() {
          return {
            ok: false,
            error: `403 denied for https://x-access-token:${pushSecret}@github.com/acme/demo.git`,
            refs: {},
          };
        },
      },
    });

    await expect(
      rejectedRuntime.applyPatchAndPush({
        remoteUrl: "https://artifacts.example.test/ns/repo.git",
        authToken: cloneSecret,
        pushUrl: "https://github.com/acme/demo.git",
        pushToken: "",
        baseBranch: "main",
        targetBranch: "juryrigg/fix-80",
        unifiedDiff: SAMPLE_DIFF,
        commitMessage: "fix: missing push token",
      }),
    ).rejects.toMatchObject({
      name: "GitRuntimeError",
      code: "AUTH_TOKEN_MISSING",
    });

    let rejectedErr: unknown;
    try {
      await rejectedRuntime.applyPatchAndPush({
        remoteUrl: "https://artifacts.example.test/ns/repo.git",
        authToken: cloneSecret,
        pushUrl: "https://github.com/acme/demo.git",
        pushToken: pushSecret,
        baseBranch: "main",
        targetBranch: "juryrigg/fix-80",
        unifiedDiff: SAMPLE_DIFF,
        commitMessage: "fix: redact push rejection",
      });
    } catch (error) {
      rejectedErr = error;
    }

    expect(rejectedErr).toBeInstanceOf(GitRuntimeError);
    expect((rejectedErr as GitRuntimeError).code).toBe("GIT_PUSH_REJECTED");
    expect((rejectedErr as GitRuntimeError).message).not.toContain(pushSecret);
    expect((rejectedErr as GitRuntimeError).message).toContain("[REDACTED]");

    const throwingRuntime = createIsomorphicGitRuntime({
      gitClient: {
        async clone(args) {
          const promises = (args.fs as ReturnType<typeof createMemoryFs>).promises;
          await promises.mkdir(`${args.dir}/src`, { recursive: true });
          await promises.writeFile(
            `${args.dir}/src/checkout.ts`,
            "export function calcTotal(price: number) {\n  return price;\n}\n",
            "utf8",
          );
        },
        async branch() {},
        async add() {},
        async remove() {},
        async commit() {
          return "e".repeat(40);
        },
        async push() {
          throw new Error(`network failure using ${pushSecret}`);
        },
      },
    });

    let thrownErr: unknown;
    try {
      await throwingRuntime.applyPatchAndPush({
        remoteUrl: "https://artifacts.example.test/ns/repo.git",
        authToken: cloneSecret,
        pushUrl: "https://github.com/acme/demo.git",
        pushToken: pushSecret,
        baseBranch: "main",
        targetBranch: "juryrigg/fix-80",
        unifiedDiff: SAMPLE_DIFF,
        commitMessage: "fix: redact push error",
      });
    } catch (error) {
      thrownErr = error;
    }

    expect(thrownErr).toBeInstanceOf(GitRuntimeError);
    expect((thrownErr as GitRuntimeError).code).toBe("GIT_OPERATION_FAILED");
    expect((thrownErr as GitRuntimeError).message).not.toContain(pushSecret);
    expect((thrownErr as GitRuntimeError).message).toContain("[REDACTED]");
  });
});
