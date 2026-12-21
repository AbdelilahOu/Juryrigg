import type { ArtifactRepoRef, ArtifactsReaderPort } from "@Juryrigg/api/modules/artifacts/index";
import { log } from "evlog";

const DEFAULT_MAX_IMPORT_POLL_ATTEMPTS = 5;
const DEFAULT_IMPORT_POLL_DELAY_MS = 250;
const MAX_IMPORT_POLL_DELAY_MS = 2_000;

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

/**
 * Wraps the Cloudflare `ARTIFACTS` binding into the strictly read-only
 * `ArtifactsReaderPort` using only `repo.readFile()` (0.01 weighted ops/read;
 * never clones, forks, or mints tokens per ADR-005). When a repository is not
 * yet present in Artifacts, imports it on demand from GitHub before reading.
 */
export function createArtifactsReaderAdapter(
  binding: ArtifactsReadOnlyBinding | null | undefined,
  options: ArtifactsAdapterOptions = {},
): ArtifactsReaderPort {
  const onUnconfigured = options.onUnconfigured ?? "empty";
  const resolveRepoName = options.resolveRepoName ?? formatArtifactsRepoName;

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

      try {
        const blob = await repo.readFile({
          ref: repoRef.ref,
          path: filePath,
        });
        if (!blob) {
          return null;
        }
        return await blob.text();
      } catch (error) {
        if (getArtifactsErrorCode(error) === "NOT_FOUND") {
          return null;
        }
        throw error;
      } finally {
        repo[Symbol.dispose]?.();
      }
    },
  };
}
