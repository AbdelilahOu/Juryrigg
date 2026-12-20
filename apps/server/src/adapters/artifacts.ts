import type { ArtifactRepoRef, ArtifactsReaderPort } from "@Juryrigg/api/modules/artifacts/index";

export type ArtifactsAdapterErrorCode = "ARTIFACTS_UNCONFIGURED";

export class ArtifactsAdapterError extends Error {
  readonly code: ArtifactsAdapterErrorCode;

  constructor(code: ArtifactsAdapterErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ArtifactsAdapterError";
    this.code = code;
  }
}

export interface ArtifactsRepoReadOnlyHandle {
  readFile(args: { ref: string; path: string }): Promise<Blob | null>;
  [Symbol.dispose]?(): void;
}

export interface ArtifactsReadOnlyBinding {
  get(name: string): Promise<ArtifactsRepoReadOnlyHandle>;
}

export interface ArtifactsAdapterOptions {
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

export function formatArtifactsRepoName(repoRef: ArtifactRepoRef): string {
  return `${repoRef.owner}--${repoRef.repo}`;
}

function getArtifactsErrorCode(error: unknown): string | null {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : null;
  }
  return null;
}

/**
 * Wraps the Cloudflare `ARTIFACTS` binding into the strictly read-only
 * `ArtifactsReaderPort` using only `repo.readFile()` (0.01 weighted ops/read;
 * never clones, forks, or mints tokens per ADR-005).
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
        repo = await binding.get(repoName);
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
