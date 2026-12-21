export interface ResolvePathHints {
  readonly errorText?: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeRelativeCandidate(filePath: string): string | null {
  let normalized = filePath.trim().replace(/\\/g, "/");
  normalized = normalized.replace(/^\/+/, "");
  while (normalized.startsWith("./")) {
    normalized = normalized.slice(2);
  }
  if (!normalized || normalized.endsWith("/")) {
    return null;
  }

  const segments = normalized.split("/");
  const cleanSegments: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === ".") {
      continue;
    }
    if (segment === ".." || segment === "node_modules" || segment === ".git") {
      return null;
    }
    cleanSegments.push(segment);
  }

  return cleanSegments.length > 0 ? cleanSegments.join("/") : null;
}

function isIgnoredRepoBlobPath(blobPath: string): boolean {
  const segments = blobPath.split("/");
  return segments.some((segment) => segment === "node_modules" || segment === ".git");
}

function hasBoundedToken(text: string, token: string): boolean {
  if (!token) {
    return false;
  }
  const pattern = new RegExp(`(?:^|[^a-z0-9_-])${escapeRegExp(token)}(?:$|[^a-z0-9_-])`);
  return pattern.test(text);
}

function hasExplicitScopeOrPathMatch(text: string, leafSegment: string): boolean {
  if (leafSegment.length < 2) {
    return false;
  }
  const escaped = escapeRegExp(leafSegment);
  const pathOrWorkspacePattern = new RegExp(
    `(?:[/\\\\]${escaped}(?:$|[^a-z0-9_-])|(?:^|[^a-z0-9_-])${escaped}:|\\b(?:scope|workspace|package)\\b[^\\n]*?(?:^|[^a-z0-9_-])${escaped}(?:$|[^a-z0-9_-]))`,
  );
  return pathOrWorkspacePattern.test(text);
}

function scoreMatchAgainstErrorText(
  matchPath: string,
  normalizedCandidate: string,
  errorTextLower: string,
): number {
  const prefix = matchPath.slice(0, matchPath.length - normalizedCandidate.length - 1);
  if (!prefix) {
    return 0;
  }

  const prefixLower = prefix.toLowerCase();
  if (hasBoundedToken(errorTextLower, prefixLower)) {
    return 3;
  }

  const segments = prefixLower.split("/").filter(Boolean);
  const leafSegment = segments[segments.length - 1] ?? "";
  if (!leafSegment) {
    return 0;
  }

  if (hasExplicitScopeOrPathMatch(errorTextLower, leafSegment)) {
    return 2;
  }

  if (leafSegment.length >= 2 && hasBoundedToken(errorTextLower, leafSegment)) {
    return 1;
  }

  return 0;
}

/**
 * Resolves a package-relative path (e.g. `src/index.ts`) against a repository's
 * blob paths (e.g. `apps/server/src/index.ts`, `apps/web/src/index.ts`).
 *
 * - Returns the single match directly when exactly 1 repo-root blob ends with
 *   `/${relativePath}`.
 * - When multiple matches exist, disambiguates using workspace/scope hints from
 *   `hints.errorText` (e.g. `apps/server` or `Scope failed .../server`).
 * - Fails closed (returns `null`) when 0 matches exist or when disambiguation
 *   remains ambiguous/tied.
 */
export function resolveMonorepoPath(
  repoBlobPaths: readonly string[],
  relativePath: string,
  hints?: ResolvePathHints,
): string | null {
  const normalizedCandidate = normalizeRelativeCandidate(relativePath);
  if (!normalizedCandidate) {
    return null;
  }

  const suffix = `/${normalizedCandidate}`;
  const seen = new Set<string>();
  const matches: string[] = [];

  for (const rawBlobPath of repoBlobPaths) {
    const blobPath = rawBlobPath.trim().replace(/\\/g, "/").replace(/^\/+/, "");
    if (!blobPath || isIgnoredRepoBlobPath(blobPath)) {
      continue;
    }
    if (blobPath.endsWith(suffix) && !seen.has(blobPath)) {
      seen.add(blobPath);
      matches.push(blobPath);
    }
  }

  if (matches.length === 0) {
    return null;
  }

  if (matches.length === 1) {
    return matches[0] ?? null;
  }

  const errorText = hints?.errorText?.trim();
  if (!errorText) {
    return null;
  }

  const errorTextLower = errorText.toLowerCase();
  let bestScore = 0;
  let bestMatches: string[] = [];

  for (const match of matches) {
    const score = scoreMatchAgainstErrorText(match, normalizedCandidate, errorTextLower);
    if (score > bestScore) {
      bestScore = score;
      bestMatches = [match];
    } else if (score === bestScore && score > 0) {
      bestMatches.push(match);
    }
  }

  if (bestScore === 0 || bestMatches.length !== 1) {
    return null;
  }

  return bestMatches[0] ?? null;
}
