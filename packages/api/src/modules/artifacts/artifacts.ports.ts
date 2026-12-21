import type { ArtifactRepoRef } from "./artifacts.schemas";
import { resolveMonorepoPath, type ResolvePathHints } from "./path-resolution";

/**
 * Read-only port for inspecting repository files via Cloudflare Artifacts (`repo.readFile()`).
 *
 * Intentionally exposes NO clone, fetch, fork, token-minting, or write methods so
 * diagnosis steps remain strictly read-only and within ADR-005 free-tier quota
 * discipline (0.01 weighted ops per file read).
 */
export interface ArtifactsReaderPort {
  readFile(repoRef: ArtifactRepoRef, filePath: string): Promise<string | null>;
  resolvePath?(
    repoRef: ArtifactRepoRef,
    relativePath: string,
    hints?: ResolvePathHints,
  ): Promise<string | null>;
}

export type InMemoryRepoFiles = Readonly<Record<string, string>>;

/**
 * Either a flat map of `filePath -> content` (applied to any `ArtifactRepoRef`)
 * or a repo-scoped map keyed by `owner/repo@ref` (or `owner/repo`) -> `filePath -> content`.
 */
export type InMemoryArtifactsFixture =
  | InMemoryRepoFiles
  | Readonly<Record<string, InMemoryRepoFiles>>;

export interface InMemoryArtifactsReadCall {
  readonly repoRef: ArtifactRepoRef;
  readonly filePath: string;
}

export interface InMemoryArtifactsReader extends ArtifactsReaderPort {
  readonly calls: readonly InMemoryArtifactsReadCall[];
}

export function formatArtifactRepoKey(repoRef: ArtifactRepoRef): string {
  return `${repoRef.owner}/${repoRef.repo}@${repoRef.ref}`;
}

function isFlatFileMap(files: InMemoryArtifactsFixture): files is InMemoryRepoFiles {
  for (const value of Object.values(files)) {
    return typeof value === "string";
  }
  return true;
}

function normalizeLookupPath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
}

/**
 * In-memory fake implementation of `ArtifactsReaderPort` for unit tests and
 * offline local development (ADR-007).
 */
export function createInMemoryArtifactsReader(
  files: InMemoryArtifactsFixture = {},
): InMemoryArtifactsReader {
  const calls: InMemoryArtifactsReadCall[] = [];
  const flat = isFlatFileMap(files);

  const getRepoFiles = (repoRef: ArtifactRepoRef): InMemoryRepoFiles | undefined =>
    flat
      ? files
      : (files[formatArtifactRepoKey(repoRef)] ?? files[`${repoRef.owner}/${repoRef.repo}`]);

  return {
    calls,
    async readFile(repoRef: ArtifactRepoRef, filePath: string): Promise<string | null> {
      calls.push({ repoRef: { ...repoRef }, filePath });

      const normalizedPath = normalizeLookupPath(filePath);
      const repoFiles = getRepoFiles(repoRef);

      if (!repoFiles) {
        return null;
      }

      if (Object.hasOwn(repoFiles, filePath)) {
        return repoFiles[filePath] ?? null;
      }

      if (Object.hasOwn(repoFiles, normalizedPath)) {
        return repoFiles[normalizedPath] ?? null;
      }

      return null;
    },
    async resolvePath(
      repoRef: ArtifactRepoRef,
      relativePath: string,
      hints?: ResolvePathHints,
    ): Promise<string | null> {
      const repoFiles = getRepoFiles(repoRef);
      if (!repoFiles) {
        return null;
      }

      return resolveMonorepoPath(Object.keys(repoFiles), relativePath, hints);
    },
  };
}
