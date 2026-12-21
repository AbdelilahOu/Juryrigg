import {
  formatArtifactRepoKey,
  resolveMonorepoPath,
  type ArtifactRepoRef,
  type ArtifactsReaderPort,
  type ResolvePathHints,
} from "@Juryrigg/api/modules/artifacts/index";
import { log } from "evlog";

const DEFAULT_MAX_IMPORT_POLL_ATTEMPTS = 5;
const DEFAULT_IMPORT_POLL_DELAY_MS = 250;
const MAX_IMPORT_POLL_DELAY_MS = 2_000;
const DEFAULT_GITHUB_API_BASE_URL = "https://api.github.com";
const GITHUB_API_VERSION = "2022-11-28";
const GITHUB_JSON_ACCEPT_HEADER = "application/vnd.github+json";
const GITHUB_RAW_ACCEPT_HEADER = "application/vnd.github.raw+json";
const GITHUB_USER_AGENT = "Juryrigg";

export type ArtifactsAdapterErrorCode =
  | "ARTIFACTS_UNCONFIGURED"
  | "IMPORT_IN_PROGRESS"
  | "IMPORT_FAILED";

export class ArtifactsAdapterError extends Error {
  readonly code: ArtifactsAdapterErrorCode;
  readonly artifactsCode?: string;

  constructor(
    code: ArtifactsAdapterErrorCode,
    message: string,
    options?: ErrorOptions & { artifactsCode?: string },
  ) {
    super(message, options);
    this.name = "ArtifactsAdapterError";
    this.code = code;
    this.artifactsCode = options?.artifactsCode;
  }
}

export interface ArtifactsImportParams {
  source: {
    url: string;
    branch?: string;
    depth?: number;
  };
  target: {
    name: string;
    opts?: {
      description?: string;
      readOnly?: boolean;
    };
  };
}

export interface ArtifactsImportResult {
  id: string;
  name: string;
  description: string | null;
  defaultBranch: string;
  remote: string;
  token: string;
}

export interface ArtifactsRepoReadOnlyHandle {
  readFile(args: { ref: string; path: string }): Promise<Blob | null>;
  [Symbol.dispose]?(): void;
}

export interface ArtifactsReadOnlyBinding {
  get(name: string): Promise<ArtifactsRepoReadOnlyHandle>;
  import?(params: ArtifactsImportParams): Promise<ArtifactsImportResult>;
}

export interface ArtifactsImportOptions {
  /**
   * Optional GitHub personal access token or installation token used for
   * authenticating HTTPS imports of private GitHub repositories.
   * Never logged or included in error messages.
   */
  githubToken?: string;
  /**
   * Maximum number of bounded retries when `binding.get()` throws
   * `IMPORT_IN_PROGRESS`. Defaults to 5.
   */
  maxImportPollAttempts?: number;
  /**
   * Base delay (in ms) between `IMPORT_IN_PROGRESS` poll attempts.
   * Defaults to 250ms (linear backoff capped at 2000ms).
   */
  importPollDelayMs?: number;
  /**
   * Injectable delay helper for deterministic unit testing.
   */
  sleep?: (ms: number) => Promise<void>;
}

export interface ArtifactsAdapterOptions extends ArtifactsImportOptions {
  /**
   * Behavior when the Cloudflare `ARTIFACTS` binding is not configured
   * (e.g. offline `alchemy dev` or CI per ADR-007).
   * - `"empty"` (default): safely returns `null` for reads so diagnosis can proceed without crashing.
   * - `"throw"`: throws `ArtifactsAdapterError("ARTIFACTS_UNCONFIGURED")`.
   */
  onUnconfigured?: "empty" | "throw";
  /**
   * Maps a GitHub `{ owner, repo, ref }` target to the Artifacts namespace repo name.
   * Defaults to `${owner}--${repo}`.
   */
  resolveRepoName?: (repoRef: ArtifactRepoRef) => string;
  /**
   * Optional GitHub REST API base URL for PR-branch raw file fallback.
   * Defaults to `"https://api.github.com"`.
   */
  githubApiBaseUrl?: string;
  /**
   * Injectable `fetch` implementation for deterministic unit testing of the
   * GitHub Contents API fallback.
   */
  fetchImpl?: typeof fetch;
}

export interface EnsureArtifactsRepoTarget {
  repoName: string;
  owner: string;
  repo: string;
  branch?: string;
  description?: string;
}

export function formatArtifactsRepoName(repoRef: ArtifactRepoRef): string {
  return `${repoRef.owner}--${repoRef.repo}`;
}

export function parseArtifactsRepoName(repoName: string): { owner: string; repo: string } | null {
  const trimmed = repoName.trim();
  const separatorIndex = trimmed.indexOf("--");
  if (separatorIndex <= 0) {
    return null;
  }

  const owner = trimmed.slice(0, separatorIndex);
  const repo = trimmed.slice(separatorIndex + 2);
  if (!owner || !repo || /[\s/]/.test(owner) || /[\s/]/.test(repo)) {
    return null;
  }

  return { owner, repo };
}

export function buildGitHubImportUrl(owner: string, repo: string, githubToken?: string): string {
  const encodedOwner = encodeURIComponent(owner);
  const encodedRepo = encodeURIComponent(repo);
  const normalizedToken = githubToken?.trim();

  if (normalizedToken) {
    return `https://x-access-token:${encodeURIComponent(normalizedToken)}@github.com/${encodedOwner}/${encodedRepo}.git`;
  }

  return `https://github.com/${encodedOwner}/${encodedRepo}.git`;
}

export function getArtifactsErrorCode(error: unknown): string | null {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : null;
  }
  return null;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function pollForImportedRepoHandle<THandle>(
  binding: { get(name: string): Promise<THandle> },
  repoName: string,
  options: ArtifactsImportOptions,
): Promise<THandle> {
  const maxAttempts = Math.max(
    0,
    options.maxImportPollAttempts ?? DEFAULT_MAX_IMPORT_POLL_ATTEMPTS,
  );
  const baseDelayMs = Math.max(0, options.importPollDelayMs ?? DEFAULT_IMPORT_POLL_DELAY_MS);
  const sleep = options.sleep ?? defaultSleep;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const delayMs = Math.min(baseDelayMs * (attempt + 1), MAX_IMPORT_POLL_DELAY_MS);
    await sleep(delayMs);

    try {
      return await binding.get(repoName);
    } catch (error) {
      if (getArtifactsErrorCode(error) === "IMPORT_IN_PROGRESS") {
        continue;
      }
      throw error;
    }
  }

  throw new ArtifactsAdapterError(
    "IMPORT_IN_PROGRESS",
    `Cloudflare Artifacts repository "${repoName}" is still importing after ${maxAttempts} retries.`,
    { artifactsCode: "IMPORT_IN_PROGRESS" },
  );
}

/**
 * Resolves a handle for an Artifacts repository, automatically importing it
 * from GitHub on demand when `binding.get(repoName)` throws `NOT_FOUND`.
 *
 * Handles:
 * - `NOT_FOUND` -> `binding.import(...)` from `https://github.com/<owner>/<repo>.git`
 *   (with `GITHUB_TOKEN` auth when configured; credentials are never logged).
 * - `ALREADY_EXISTS` race during concurrent imports -> falls through to `binding.get()`.
 * - `IMPORT_IN_PROGRESS` -> bounded brief polling, throwing a retryable
 *   `ArtifactsAdapterError("IMPORT_IN_PROGRESS")` if still importing so
 *   Cloudflare Workflows can retry the step cleanly.
 */
export async function ensureArtifactsRepoHandle<THandle>(
  binding: {
    get(name: string): Promise<THandle>;
    import?(params: ArtifactsImportParams): Promise<ArtifactsImportResult>;
  },
  target: EnsureArtifactsRepoTarget,
  options: ArtifactsImportOptions = {},
): Promise<THandle> {
  try {
    return await binding.get(target.repoName);
  } catch (error) {
    const code = getArtifactsErrorCode(error);
    if (code === "IMPORT_IN_PROGRESS") {
      return pollForImportedRepoHandle(binding, target.repoName, options);
    }
    if (code !== "NOT_FOUND" || typeof binding.import !== "function") {
      throw error;
    }
  }

  const normalizedToken = options.githubToken?.trim() || undefined;
  const importUrl = buildGitHubImportUrl(target.owner, target.repo, normalizedToken);
  const importParams: ArtifactsImportParams = {
    source: {
      url: importUrl,
      ...(target.branch ? { branch: target.branch } : {}),
    },
    target: {
      name: target.repoName,
      ...(target.description ? { opts: { description: target.description } } : {}),
    },
  };

  log.info({
    adapter: "artifacts",
    event: "artifacts_auto_import_start",
    repoName: target.repoName,
    owner: target.owner,
    repo: target.repo,
    authenticated: normalizedToken !== undefined,
  });

  try {
    await binding.import(importParams);
    log.info({
      adapter: "artifacts",
      event: "artifacts_auto_import_requested",
      repoName: target.repoName,
      owner: target.owner,
      repo: target.repo,
    });
  } catch (error) {
    const importCode = getArtifactsErrorCode(error);
    if (importCode === "ALREADY_EXISTS") {
      log.info({
        adapter: "artifacts",
        event: "artifacts_auto_import_already_exists",
        repoName: target.repoName,
        owner: target.owner,
        repo: target.repo,
      });
    } else {
      const suffix = importCode ? ` (${importCode})` : "";
      log.error({
        adapter: "artifacts",
        event: "artifacts_auto_import_failed",
        repoName: target.repoName,
        owner: target.owner,
        repo: target.repo,
        artifactsCode: importCode ?? "UNKNOWN",
      });
      throw new ArtifactsAdapterError(
        "IMPORT_FAILED",
        `Cloudflare Artifacts import failed for "${target.owner}/${target.repo}" into "${target.repoName}"${suffix}.`,
        { artifactsCode: importCode ?? undefined },
      );
    }
  }

  try {
    return await binding.get(target.repoName);
  } catch (error) {
    if (getArtifactsErrorCode(error) === "IMPORT_IN_PROGRESS") {
      return pollForImportedRepoHandle(binding, target.repoName, options);
    }
    throw error;
  }
}

function encodeGitHubContentsPath(filePath: string): string {
  return filePath
    .replace(/^\/+/, "")
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

async function readFileFromGitHubContents(
  repoRef: ArtifactRepoRef,
  filePath: string,
  githubToken: string,
  apiBaseUrl: string,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const encodedPath = encodeGitHubContentsPath(filePath);
  if (!encodedPath) {
    return null;
  }

  const baseUrl = apiBaseUrl.replace(/\/+$/, "");
  const url = `${baseUrl}/repos/${encodeURIComponent(repoRef.owner)}/${encodeURIComponent(repoRef.repo)}/contents/${encodedPath}?ref=${encodeURIComponent(repoRef.ref)}`;

  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${githubToken}`,
        Accept: GITHUB_RAW_ACCEPT_HEADER,
        "X-GitHub-Api-Version": GITHUB_API_VERSION,
        "User-Agent": GITHUB_USER_AGENT,
      },
    });

    if (!response.ok) {
      log.info({
        adapter: "artifacts",
        event: "artifacts_github_contents_fallback_miss",
        owner: repoRef.owner,
        repo: repoRef.repo,
        ref: repoRef.ref,
        path: filePath,
        status: response.status,
      });
      return null;
    }

    log.info({
      adapter: "artifacts",
      event: "artifacts_github_contents_fallback_hit",
      owner: repoRef.owner,
      repo: repoRef.repo,
      ref: repoRef.ref,
      path: filePath,
    });
    return await response.text();
  } catch {
    log.info({
      adapter: "artifacts",
      event: "artifacts_github_contents_fallback_error",
      owner: repoRef.owner,
      repo: repoRef.repo,
      ref: repoRef.ref,
      path: filePath,
    });
    return null;
  }
}

async function fetchGitHubRepoBlobPaths(
  repoRef: ArtifactRepoRef,
  githubToken: string | undefined,
  apiBaseUrl: string,
  fetchImpl: typeof fetch,
): Promise<string[] | null> {
  const baseUrl = apiBaseUrl.replace(/\/+$/, "");
  const url = `${baseUrl}/repos/${encodeURIComponent(repoRef.owner)}/${encodeURIComponent(repoRef.repo)}/git/trees/${encodeURIComponent(repoRef.ref)}?recursive=1`;

  const headers: Record<string, string> = {
    Accept: GITHUB_JSON_ACCEPT_HEADER,
    "X-GitHub-Api-Version": GITHUB_API_VERSION,
    "User-Agent": GITHUB_USER_AGENT,
  };
  if (githubToken) {
    headers.Authorization = `Bearer ${githubToken}`;
  }

  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers,
    });

    if (!response.ok) {
      log.info({
        adapter: "artifacts",
        event: "artifacts_github_tree_lookup_miss",
        owner: repoRef.owner,
        repo: repoRef.repo,
        ref: repoRef.ref,
        status: response.status,
      });
      return null;
    }

    const data = (await response.json()) as {
      tree?: Array<{ path?: unknown; type?: unknown }>;
    };
    if (!Array.isArray(data.tree)) {
      return null;
    }

    const blobPaths: string[] = [];
    for (const entry of data.tree) {
      if (entry.type === "blob" && typeof entry.path === "string" && entry.path.length > 0) {
        blobPaths.push(entry.path);
      }
    }

    log.info({
      adapter: "artifacts",
      event: "artifacts_github_tree_lookup_hit",
      owner: repoRef.owner,
      repo: repoRef.repo,
      ref: repoRef.ref,
      blobCount: blobPaths.length,
    });

    return blobPaths;
  } catch {
    log.info({
      adapter: "artifacts",
      event: "artifacts_github_tree_lookup_error",
      owner: repoRef.owner,
      repo: repoRef.repo,
      ref: repoRef.ref,
    });
    return null;
  }
}

/**
 * Wraps the Cloudflare `ARTIFACTS` binding into the strictly read-only
 * `ArtifactsReaderPort` using only `repo.readFile()` (0.01 weighted ops/read;
 * never clones, forks, or mints tokens per ADR-005). When a repository is not
 * yet present in Artifacts, imports it on demand from GitHub before reading.
 * When `repo.readFile({ ref, path })` returns `null` / `NOT_FOUND` (e.g. a PR
 * branch commit not mirrored on `main`) and `githubToken` is configured, falls
 * back to the GitHub Contents raw API.
 */
export function createArtifactsReaderAdapter(
  binding: ArtifactsReadOnlyBinding | null | undefined,
  options: ArtifactsAdapterOptions = {},
): ArtifactsReaderPort {
  const onUnconfigured = options.onUnconfigured ?? "empty";
  const resolveRepoName = options.resolveRepoName ?? formatArtifactsRepoName;
  const normalizedGitHubToken = options.githubToken?.trim() || undefined;
  const githubApiBaseUrl = options.githubApiBaseUrl ?? DEFAULT_GITHUB_API_BASE_URL;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const treeCache = new Map<string, Promise<string[] | null>>();

  if (!binding) {
    return {
      async readFile(): Promise<string | null> {
        if (onUnconfigured === "throw") {
          throw new ArtifactsAdapterError(
            "ARTIFACTS_UNCONFIGURED",
            "Cloudflare Artifacts binding (ARTIFACTS) is not configured.",
          );
        }
        return null;
      },
      async resolvePath(): Promise<string | null> {
        return null;
      },
    };
  }

  return {
    async readFile(repoRef: ArtifactRepoRef, filePath: string): Promise<string | null> {
      const repoName = resolveRepoName(repoRef);

      let repo: ArtifactsRepoReadOnlyHandle;
      try {
        repo = await ensureArtifactsRepoHandle(
          binding,
          {
            repoName,
            owner: repoRef.owner,
            repo: repoRef.repo,
          },
          options,
        );
      } catch (error) {
        if (getArtifactsErrorCode(error) === "NOT_FOUND") {
          return null;
        }
        throw error;
      }

      let foundContent: string | null = null;
      try {
        const blob = await repo.readFile({
          ref: repoRef.ref,
          path: filePath,
        });
        if (blob) {
          foundContent = await blob.text();
        }
      } catch (error) {
        if (getArtifactsErrorCode(error) !== "NOT_FOUND") {
          throw error;
        }
      } finally {
        repo[Symbol.dispose]?.();
      }

      if (foundContent !== null) {
        return foundContent;
      }

      if (normalizedGitHubToken) {
        return readFileFromGitHubContents(
          repoRef,
          filePath,
          normalizedGitHubToken,
          githubApiBaseUrl,
          fetchImpl,
        );
      }

      return null;
    },

    async resolvePath(
      repoRef: ArtifactRepoRef,
      relativePath: string,
      hints?: ResolvePathHints,
    ): Promise<string | null> {
      const cacheKey = formatArtifactRepoKey(repoRef);
      let pendingTree = treeCache.get(cacheKey);
      if (!pendingTree) {
        pendingTree = fetchGitHubRepoBlobPaths(
          repoRef,
          normalizedGitHubToken,
          githubApiBaseUrl,
          fetchImpl,
        );
        treeCache.set(cacheKey, pendingTree);
      }

      const blobPaths = await pendingTree;
      if (!blobPaths) {
        return null;
      }

      return resolveMonorepoPath(blobPaths, relativePath, hints);
    },
  };
}
