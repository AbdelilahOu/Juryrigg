const IGNORED_SCHEME_PREFIXES = [
  "node:",
  "cloudflare:",
  "workerd:",
  "bun:",
  "ext:",
  "http://",
  "https://",
  "data:",
  "blob:",
  "wasm:",
  "webpack-internal:",
] as const;

const IGNORED_PATH_PREFIXES = ["internal/", "node_modules/"] as const;

const IGNORED_EXACT_TOKENS = new Set(["<anonymous>", "anonymous", "eval", "native", "unknown"]);

const V8_FRAME_WITH_PARENS_RE = /^\s*at\s+(?:async\s+)?.*?\(([^()]+)\)\s*$/;
const V8_FRAME_BARE_RE = /^\s*at\s+(?:async\s+)?([^\s()]+)\s*$/;
const JSC_FRAME_RE = /^\s*[^@\s]*@([^\s]+)\s*$/;
const BARE_CODE_LOCATION_RE =
  /^\s*([^\s:()]+\.(?:[cm]?[jt]sx?|json|sql|svelte|vue|astro))(?::\d+(?::\d+)?)?(?:\s|$|:)/i;

const WINDOWS_DRIVE_RE = /^[a-zA-Z]:[\\/]/;
const TRAILING_LINE_COL_RE = /(?::\d+){1,2}$/;

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Normalizes a candidate repository-relative file path extracted from a stack trace
 * or PR changed-file list.
 *
 * Returns `null` when the path refers to `node_modules`, runtime internals
 * (`node:`, `cloudflare:`, `internal/`, etc.), external URLs, or attempts path
 * traversal (`..`).
 */
export function normalizeCandidateFilePath(rawPath: string): string | null {
  let candidate = rawPath.trim();
  if (candidate.length === 0 || hasControlChars(candidate)) {
    return null;
  }

  // Strip surrounding quotes if present
  if (
    (candidate.startsWith('"') && candidate.endsWith('"')) ||
    (candidate.startsWith("'") && candidate.endsWith("'"))
  ) {
    candidate = candidate.slice(1, -1).trim();
  }

  if (candidate.length === 0 || IGNORED_EXACT_TOKENS.has(candidate.toLowerCase())) {
    return null;
  }

  const lowerCandidate = candidate.toLowerCase();
  for (const prefix of IGNORED_SCHEME_PREFIXES) {
    if (lowerCandidate.startsWith(prefix)) {
      return null;
    }
  }

  // Strip trailing :line or :line:col before scheme/query cleanup
  candidate = candidate.replace(TRAILING_LINE_COL_RE, "");

  // Normalize file:// URLs (including file://localhost/...)
  if (candidate.toLowerCase().startsWith("file://")) {
    candidate = candidate.slice("file://".length);
    if (candidate.toLowerCase().startsWith("localhost/")) {
      candidate = candidate.slice("localhost".length);
    }
    try {
      candidate = decodeURIComponent(candidate);
    } catch {
      return null;
    }
  }

  // Strip query string / hash from ESM or bundler URLs, then re-strip any :line:col
  const queryOrHashIndex = candidate.search(/[?#]/);
  if (queryOrHashIndex !== -1) {
    candidate = candidate.slice(0, queryOrHashIndex);
  }
  candidate = candidate.replace(TRAILING_LINE_COL_RE, "");

  // Reject Windows drive paths (e.g. C:\foo\bar.ts or /C:/foo/bar.ts)
  if (WINDOWS_DRIVE_RE.test(candidate) || /^\/[a-zA-Z]:[\\/]/.test(candidate)) {
    return null;
  }

  // Normalize separators to POSIX forward slashes
  candidate = candidate.replace(/\\/g, "/");

  // Re-check ignored schemes after decoding
  const normalizedLower = candidate.toLowerCase();
  for (const prefix of IGNORED_SCHEME_PREFIXES) {
    if (normalizedLower.startsWith(prefix)) {
      return null;
    }
  }

  // Reject remaining colons (unknown URI schemes or malformed locations)
  if (candidate.includes(":")) {
    return null;
  }

  // Strip leading slashes and `./` prefixes
  candidate = candidate.replace(/^\/+/, "");
  while (candidate.startsWith("./")) {
    candidate = candidate.slice(2);
  }

  if (candidate.length === 0 || candidate.endsWith("/")) {
    return null;
  }

  // Inspect segments for traversal, node_modules, or empty/dot segments
  const rawSegments = candidate.split("/");
  const cleanSegments: string[] = [];

  for (const segment of rawSegments) {
    if (segment === "" || segment === ".") {
      continue;
    }
    if (segment === "..") {
      return null;
    }
    if (segment === "node_modules") {
      return null;
    }
    cleanSegments.push(segment);
  }

  if (cleanSegments.length === 0) {
    return null;
  }

  const normalized = cleanSegments.join("/");
  const finalLower = normalized.toLowerCase();

  for (const prefix of IGNORED_PATH_PREFIXES) {
    if (finalLower.startsWith(prefix)) {
      return null;
    }
  }

  if (IGNORED_EXACT_TOKENS.has(finalLower)) {
    return null;
  }

  return normalized;
}

function extractRawLocationFromLine(line: string): string | null {
  const v8ParenMatch = V8_FRAME_WITH_PARENS_RE.exec(line);
  if (v8ParenMatch?.[1]) {
    return v8ParenMatch[1];
  }

  const v8BareMatch = V8_FRAME_BARE_RE.exec(line);
  if (v8BareMatch?.[1]) {
    return v8BareMatch[1];
  }

  const jscMatch = JSC_FRAME_RE.exec(line);
  if (jscMatch?.[1]) {
    return jscMatch[1];
  }

  const bareCodeMatch = BARE_CODE_LOCATION_RE.exec(line);
  if (bareCodeMatch?.[1]) {
    return bareCodeMatch[1];
  }

  return null;
}

/**
 * Extracts unique, normalized, repository-relative file paths from a JS/TS/Worker
 * stack trace, preserving frame order.
 */
export function extractStackTraceFilePaths(stackTrace: string): string[] {
  if (stackTrace.trim().length === 0) {
    return [];
  }

  const seen = new Set<string>();
  const results: string[] = [];

  for (const line of stackTrace.split(/\r?\n/)) {
    const rawLocation = extractRawLocationFromLine(line);
    if (!rawLocation) {
      continue;
    }

    const normalized = normalizeCandidateFilePath(rawLocation);
    if (!normalized || seen.has(normalized)) {
      continue;
    }

    seen.add(normalized);
    results.push(normalized);
  }

  return results;
}

export interface ExtractedCandidateFiles {
  paths: string[];
  rejectedPaths: string[];
}

/**
 * Combines candidate repository-relative file paths from a stack trace, PR changed
 * files, and any explicitly requested paths. Deduplicates while preserving order.
 */
export function collectCandidateFilePaths(input: {
  stackTrace?: string;
  changedFiles?: readonly string[];
  candidatePaths?: readonly string[];
}): ExtractedCandidateFiles {
  const seen = new Set<string>();
  const paths: string[] = [];
  const rejectedSeen = new Set<string>();
  const rejectedPaths: string[] = [];

  const addNormalized = (path: string) => {
    if (!seen.has(path)) {
      seen.add(path);
      paths.push(path);
    }
  };

  if (input.stackTrace) {
    for (const path of extractStackTraceFilePaths(input.stackTrace)) {
      addNormalized(path);
    }
  }

  const explicitLists = [input.changedFiles ?? [], input.candidatePaths ?? []];
  for (const list of explicitLists) {
    for (const rawPath of list) {
      const normalized = normalizeCandidateFilePath(rawPath);
      if (normalized) {
        addNormalized(normalized);
      } else if (rawPath.trim().length > 0 && !rejectedSeen.has(rawPath)) {
        rejectedSeen.add(rawPath);
        rejectedPaths.push(rawPath);
      }
    }
  }

  return { paths, rejectedPaths };
}
