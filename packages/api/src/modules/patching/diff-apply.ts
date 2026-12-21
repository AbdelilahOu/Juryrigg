import { MAX_UNPACKED_TREE_BYTES } from "./patching.schemas";

export type PatchApplyErrorCode =
  | "EMPTY_DIFF"
  | "INVALID_DIFF_FORMAT"
  | "INVALID_PATH"
  | "FILE_NOT_FOUND"
  | "FILE_ALREADY_EXISTS"
  | "CONTEXT_MISMATCH"
  | "TREE_SIZE_EXCEEDED";

export interface PatchApplyErrorOptions {
  readonly filePath?: string;
  readonly hunkIndex?: number;
  readonly lineNumber?: number;
  readonly details?: Readonly<Record<string, unknown>>;
}

export class PatchApplyError extends Error {
  readonly code: PatchApplyErrorCode;
  readonly filePath?: string;
  readonly hunkIndex?: number;
  readonly lineNumber?: number;
  readonly details?: Readonly<Record<string, unknown>>;

  constructor(code: PatchApplyErrorCode, message: string, options: PatchApplyErrorOptions = {}) {
    super(message);
    this.name = "PatchApplyError";
    this.code = code;
    this.filePath = options.filePath;
    this.hunkIndex = options.hunkIndex;
    this.lineNumber = options.lineNumber;
    this.details = options.details;
  }
}

export class ForbiddenTargetBranchError extends Error {
  readonly code = "FORBIDDEN_TARGET_BRANCH" as const;
  readonly branchName: string;
  readonly defaultBranch: string;

  constructor(branchName: string, defaultBranch: string, reason: string) {
    super(reason);
    this.name = "ForbiddenTargetBranchError";
    this.branchName = branchName;
    this.defaultBranch = defaultBranch;
  }
}

export interface ApplyUnifiedDiffOptions {
  readonly maxTreeBytes?: number;
}

export interface ApplyUnifiedDiffResult {
  readonly files: Record<string, string>;
  readonly filesModified: string[];
  readonly filesCreated: string[];
  readonly filesDeleted: string[];
  readonly totalBytes: number;
}

interface ParsedHunkLine {
  readonly kind: "context" | "remove" | "add";
  readonly text: string;
  noNewlineAtEof: boolean;
}

interface ParsedHunk {
  readonly oldStart: number;
  readonly oldCount: number;
  readonly newStart: number;
  readonly newCount: number;
  readonly lines: ParsedHunkLine[];
}

interface ParsedFilePatch {
  readonly oldPath: string | null;
  readonly newPath: string | null;
  readonly hunks: ParsedHunk[];
}

const utf8Encoder = new TextEncoder();

const HUNK_HEADER_REGEX = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

const NO_NEWLINE_MARKER = "\\ No newline at end of file";

const PROTECTED_BRANCH_NAMES = new Set(["main", "master"]);

function stripBranchPrefix(branch: string): string {
  return branch.trim().replace(/^refs\/heads\//i, "");
}

/**
 * Strips any `?expires=<unix>` query suffix from a Cloudflare Artifacts write token
 * before passing it to Git Smart HTTP Basic authentication (ADR-008).
 */
export function normalizeArtifactsGitToken(rawToken: string): string {
  const trimmed = rawToken.trim();
  if (trimmed.length === 0) {
    throw new Error("Artifacts git token must not be empty");
  }

  const queryIndex = trimmed.indexOf("?");
  if (queryIndex === -1) {
    return trimmed;
  }

  const baseToken = trimmed.slice(0, queryIndex);
  const query = trimmed.slice(queryIndex + 1);
  const params = query
    .split("&")
    .filter((segment) => segment.length > 0 && !/^expires=/i.test(segment));

  if (baseToken.length === 0) {
    throw new Error("Artifacts git token is empty after stripping query parameters");
  }

  return params.length > 0 ? `${baseToken}?${params.join("&")}` : baseToken;
}

/**
 * Strictly rejects pushing directly to `main`, `master`, or the repository's
 * configured `defaultBranch` (ADR-006 zero autonomous merges invariant).
 */
export function assertNonDefaultTargetBranch(branchName: string, defaultBranch: string): void {
  const normalizedBranch = stripBranchPrefix(branchName);
  const normalizedDefault = stripBranchPrefix(defaultBranch);

  if (normalizedBranch.length === 0) {
    throw new ForbiddenTargetBranchError(
      branchName,
      defaultBranch,
      "Target branch name must not be empty",
    );
  }

  const lowerBranch = normalizedBranch.toLowerCase();
  const lowerDefault = normalizedDefault.toLowerCase();

  if (PROTECTED_BRANCH_NAMES.has(lowerBranch)) {
    throw new ForbiddenTargetBranchError(
      branchName,
      defaultBranch,
      `Refusing to push directly to protected branch "${normalizedBranch}" (ADR-006 zero autonomous merges)`,
    );
  }

  if (lowerDefault.length > 0 && lowerBranch === lowerDefault) {
    throw new ForbiddenTargetBranchError(
      branchName,
      defaultBranch,
      `Refusing to push directly to default branch "${normalizedDefault}" (ADR-006 zero autonomous merges)`,
    );
  }
}

function measureTreeBytes(files: Readonly<Record<string, string>>): number {
  let total = 0;
  for (const [filePath, content] of Object.entries(files)) {
    total += utf8Encoder.encode(filePath).byteLength + utf8Encoder.encode(content).byteLength;
  }
  return total;
}

function parseHeaderPath(rawHeaderValue: string, expectedPrefix: "a/" | "b/"): string | null {
  // Strip optional tab-delimited timestamp (e.g., "--- a/foo.ts\t2026-01-01 00:00:00 +0000")
  const tabIndex = rawHeaderValue.indexOf("\t");
  let value = (tabIndex === -1 ? rawHeaderValue : rawHeaderValue.slice(0, tabIndex)).trim();

  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    value = value.slice(1, -1);
  }

  if (value === "/dev/null") {
    return null;
  }

  if (value.startsWith(expectedPrefix)) {
    value = value.slice(expectedPrefix.length);
  }

  return assertSafeRelativePath(value);
}

function assertSafeRelativePath(rawPath: string): string {
  if (rawPath.length === 0) {
    throw new PatchApplyError("INVALID_PATH", "Patch file path must not be empty");
  }

  if (rawPath.includes("\0")) {
    throw new PatchApplyError("INVALID_PATH", `Patch file path contains null byte: ${rawPath}`, {
      filePath: rawPath,
    });
  }

  if (rawPath.startsWith("/") || rawPath.startsWith("\\") || /^[a-zA-Z]:/.test(rawPath)) {
    throw new PatchApplyError("INVALID_PATH", `Absolute patch paths are forbidden: ${rawPath}`, {
      filePath: rawPath,
    });
  }

  if (rawPath.includes("\\")) {
    throw new PatchApplyError(
      "INVALID_PATH",
      `Backslashes in patch paths are forbidden: ${rawPath}`,
      {
        filePath: rawPath,
      },
    );
  }

  const segments = rawPath.split("/");
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === "..") {
      throw new PatchApplyError(
        "INVALID_PATH",
        `Path traversal or empty segment is forbidden: ${rawPath}`,
        { filePath: rawPath },
      );
    }
  }

  if (segments[0] === ".git") {
    throw new PatchApplyError(
      "INVALID_PATH",
      `Modifying .git metadata paths is forbidden: ${rawPath}`,
      { filePath: rawPath },
    );
  }

  return rawPath;
}

function isDiffSectionHeader(lines: readonly string[], index: number): boolean {
  const line = lines[index];
  if (line === undefined) {
    return false;
  }

  return (
    line.startsWith("@@ ") ||
    line.startsWith("diff --git ") ||
    (line.startsWith("--- ") && (lines[index + 1]?.startsWith("+++ ") ?? false)) ||
    line.startsWith("index ") ||
    line.startsWith("new file mode ") ||
    line.startsWith("deleted file mode ") ||
    line.startsWith("old mode ") ||
    line.startsWith("new mode ") ||
    line.startsWith("similarity index ") ||
    line.startsWith("rename from ") ||
    line.startsWith("rename to ")
  );
}

function parseUnifiedDiff(unifiedDiff: string): ParsedFilePatch[] {
  const normalized = unifiedDiff.replace(/\r\n/g, "\n");
  if (normalized.trim().length === 0) {
    throw new PatchApplyError("EMPTY_DIFF", "Unified diff must not be empty");
  }

  const lines = normalized.split("\n");
  // Drop trailing empty string created by final newline so line indexing stays clean.
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  const filePatches: ParsedFilePatch[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";

    // Skip git extended headers or blank separator lines between file diffs.
    if (
      line.length === 0 ||
      line.startsWith("diff --git ") ||
      line.startsWith("index ") ||
      line.startsWith("new file mode ") ||
      line.startsWith("deleted file mode ") ||
      line.startsWith("old mode ") ||
      line.startsWith("new mode ") ||
      line.startsWith("similarity index ") ||
      line.startsWith("rename from ") ||
      line.startsWith("rename to ")
    ) {
      i += 1;
      continue;
    }

    if (!line.startsWith("--- ")) {
      throw new PatchApplyError(
        "INVALID_DIFF_FORMAT",
        `Expected '--- ' file header at diff line ${i + 1}, got: ${line}`,
        { lineNumber: i + 1 },
      );
    }

    const oldPath = parseHeaderPath(line.slice(4), "a/");
    i += 1;

    const nextLine = lines[i];
    if (nextLine === undefined || !nextLine.startsWith("+++ ")) {
      throw new PatchApplyError(
        "INVALID_DIFF_FORMAT",
        `Expected '+++ ' file header at diff line ${i + 1}`,
        { lineNumber: i + 1 },
      );
    }

    const newPath = parseHeaderPath(nextLine.slice(4), "b/");
    i += 1;

    if (oldPath === null && newPath === null) {
      throw new PatchApplyError(
        "INVALID_DIFF_FORMAT",
        "Diff file header cannot have /dev/null for both old and new paths",
        { lineNumber: i },
      );
    }

    const hunks: ParsedHunk[] = [];

    while (i < lines.length) {
      const hunkHeaderLine = lines[i] ?? "";
      if (!hunkHeaderLine.startsWith("@@ ")) {
        break;
      }

      const match = HUNK_HEADER_REGEX.exec(hunkHeaderLine);
      if (!match) {
        throw new PatchApplyError(
          "INVALID_DIFF_FORMAT",
          `Invalid hunk header at diff line ${i + 1}: ${hunkHeaderLine}`,
          { filePath: newPath ?? oldPath ?? undefined, lineNumber: i + 1 },
        );
      }

      const oldStart = Number.parseInt(match[1]!, 10);
      const newStart = Number.parseInt(match[3]!, 10);
      i += 1;

      const hunkLines: ParsedHunkLine[] = [];
      let seenOld = 0;
      let seenNew = 0;

      // Derive old/new counts directly from the hunk body so inaccurate LLM hunk
      // headers (e.g. off-by-one counts) are tolerated while still validating each line.
      while (i < lines.length) {
        const bodyLine = lines[i] ?? "";

        if (bodyLine === NO_NEWLINE_MARKER) {
          const prev = hunkLines[hunkLines.length - 1];
          if (!prev) {
            throw new PatchApplyError(
              "INVALID_DIFF_FORMAT",
              `Unexpected '${NO_NEWLINE_MARKER}' without a preceding hunk line at diff line ${i + 1}`,
              { filePath: newPath ?? oldPath ?? undefined, lineNumber: i + 1 },
            );
          }
          prev.noNewlineAtEof = true;
          i += 1;
          continue;
        }

        if (isDiffSectionHeader(lines, i)) {
          break;
        }

        if (bodyLine.length === 0) {
          let lookahead = i + 1;
          while (lookahead < lines.length && lines[lookahead] === "") {
            lookahead += 1;
          }
          if (lookahead >= lines.length || isDiffSectionHeader(lines, lookahead)) {
            // Trailing blank separator line(s) between hunks, between files, or at EOF.
            i = lookahead;
            break;
          }

          // Blank line inside a hunk body whose leading space was stripped.
          hunkLines.push({ kind: "context", text: "", noNewlineAtEof: false });
          seenOld += 1;
          seenNew += 1;
          i += 1;
          continue;
        }

        const prefix = bodyLine[0];
        if (prefix === " ") {
          hunkLines.push({ kind: "context", text: bodyLine.slice(1), noNewlineAtEof: false });
          seenOld += 1;
          seenNew += 1;
          i += 1;
        } else if (prefix === "-") {
          hunkLines.push({ kind: "remove", text: bodyLine.slice(1), noNewlineAtEof: false });
          seenOld += 1;
          i += 1;
        } else if (prefix === "+") {
          hunkLines.push({ kind: "add", text: bodyLine.slice(1), noNewlineAtEof: false });
          seenNew += 1;
          i += 1;
        } else {
          throw new PatchApplyError(
            "INVALID_DIFF_FORMAT",
            `Unexpected line inside hunk at diff line ${i + 1}: ${bodyLine}`,
            { filePath: newPath ?? oldPath ?? undefined, lineNumber: i + 1 },
          );
        }
      }

      if (hunkLines.length === 0) {
        throw new PatchApplyError(
          "INVALID_DIFF_FORMAT",
          `Hunk #${hunks.length + 1} for ${newPath ?? oldPath} contains no lines`,
          {
            filePath: newPath ?? oldPath ?? undefined,
            hunkIndex: hunks.length,
          },
        );
      }

      hunks.push({
        oldStart,
        oldCount: seenOld,
        newStart,
        newCount: seenNew,
        lines: hunkLines,
      });
    }

    if (hunks.length === 0) {
      throw new PatchApplyError(
        "INVALID_DIFF_FORMAT",
        `File patch for ${newPath ?? oldPath} contains no hunks`,
        { filePath: newPath ?? oldPath ?? undefined },
      );
    }

    filePatches.push({ oldPath, newPath, hunks });
  }

  if (filePatches.length === 0) {
    throw new PatchApplyError("EMPTY_DIFF", "Unified diff contained no file patches");
  }

  return filePatches;
}

function splitContentLines(content: string): { lines: string[]; hasTrailingNewline: boolean } {
  if (content.length === 0) {
    return { lines: [], hasTrailingNewline: false };
  }
  const hasTrailingNewline = content.endsWith("\n");
  const trimmed = hasTrailingNewline ? content.slice(0, -1) : content;
  return { lines: trimmed.split("\n"), hasTrailingNewline };
}

function extractExpectedOldLines(hunkLines: readonly ParsedHunkLine[]): string[] {
  const expected: string[] = [];
  for (const line of hunkLines) {
    if (line.kind === "context" || line.kind === "remove") {
      expected.push(line.text);
    }
  }
  return expected;
}

function trimTrailingEmptyContextLines(hunkLines: readonly ParsedHunkLine[]): ParsedHunkLine[] {
  let end = hunkLines.length;
  while (end > 0) {
    const line = hunkLines[end - 1]!;
    if (line.kind === "context" && line.text === "" && !line.noNewlineAtEof) {
      end -= 1;
    } else {
      break;
    }
  }
  return end === hunkLines.length ? [...hunkLines] : hunkLines.slice(0, end);
}

function matchesExpectedLinesAt(
  originalLines: readonly string[],
  startIndex: number,
  expectedOldLines: readonly string[],
): boolean {
  if (startIndex < 0 || startIndex + expectedOldLines.length > originalLines.length) {
    return false;
  }
  for (let offset = 0; offset < expectedOldLines.length; offset += 1) {
    if (originalLines[startIndex + offset] !== expectedOldLines[offset]) {
      return false;
    }
  }
  return true;
}

type HunkMatchResult =
  | { readonly status: "matched"; readonly startIndex: number }
  | { readonly status: "none" }
  | {
      readonly status: "ambiguous";
      readonly distance: number;
      readonly candidates: readonly [number, number];
    };

function findUniqueClosestHunkMatch(
  originalLines: readonly string[],
  expectedOldLines: readonly string[],
  targetStartIndex: number,
  minStartIndex: number,
): HunkMatchResult {
  const maxStartIndex = originalLines.length - expectedOldLines.length;
  if (maxStartIndex < minStartIndex) {
    return { status: "none" };
  }

  if (
    targetStartIndex >= minStartIndex &&
    targetStartIndex <= maxStartIndex &&
    matchesExpectedLinesAt(originalLines, targetStartIndex, expectedOldLines)
  ) {
    return { status: "matched", startIndex: targetStartIndex };
  }

  const maxDistance = Math.max(targetStartIndex - minStartIndex, maxStartIndex - targetStartIndex);

  for (let distance = 1; distance <= maxDistance; distance += 1) {
    const before = targetStartIndex - distance;
    const after = targetStartIndex + distance;

    const beforeMatches =
      before >= minStartIndex &&
      before <= maxStartIndex &&
      matchesExpectedLinesAt(originalLines, before, expectedOldLines);
    const afterMatches =
      after >= minStartIndex &&
      after <= maxStartIndex &&
      matchesExpectedLinesAt(originalLines, after, expectedOldLines);

    if (beforeMatches && afterMatches) {
      return { status: "ambiguous", distance, candidates: [before, after] };
    }
    if (beforeMatches) {
      return { status: "matched", startIndex: before };
    }
    if (afterMatches) {
      return { status: "matched", startIndex: after };
    }
  }

  return { status: "none" };
}

function applyHunksToLines(
  filePath: string,
  originalLines: string[],
  originalHasTrailingNewline: boolean,
  hunks: readonly ParsedHunk[],
  isNewFile: boolean,
): string {
  const outputLines: string[] = [];
  let cursor = 0; // 0-based index into originalLines
  let lastOffset = 0; // line offset carried from the previous matched hunk
  let outputHasTrailingNewline = isNewFile ? true : originalHasTrailingNewline;
  let lastHunkTouchedEof = false;

  for (let hunkIndex = 0; hunkIndex < hunks.length; hunkIndex += 1) {
    const hunk = hunks[hunkIndex]!;
    const expectedOldLines = extractExpectedOldLines(hunk.lines);
    const expectedStartIndex =
      expectedOldLines.length === 0 ? Math.max(0, hunk.oldStart) : Math.max(0, hunk.oldStart - 1);
    const targetStartIndex = expectedStartIndex + lastOffset;

    let matchedStartIndex: number;
    let effectiveLines: readonly ParsedHunkLine[] = hunk.lines;

    if (expectedOldLines.length === 0) {
      if (targetStartIndex < cursor) {
        throw new PatchApplyError(
          "INVALID_DIFF_FORMAT",
          `Overlapping or out-of-order hunk #${hunkIndex + 1} in ${filePath}`,
          { filePath, hunkIndex, lineNumber: hunk.oldStart },
        );
      }

      if (targetStartIndex > originalLines.length) {
        throw new PatchApplyError(
          "CONTEXT_MISMATCH",
          `Hunk #${hunkIndex + 1} starts at line ${targetStartIndex + 1}, beyond end of ${filePath} (${originalLines.length} lines)`,
          { filePath, hunkIndex, lineNumber: targetStartIndex + 1 },
        );
      }

      matchedStartIndex = targetStartIndex;
    } else {
      let match = findUniqueClosestHunkMatch(
        originalLines,
        expectedOldLines,
        targetStartIndex,
        cursor,
      );

      if (match.status === "none") {
        const trimmedLines = trimTrailingEmptyContextLines(hunk.lines);
        if (trimmedLines.length < hunk.lines.length) {
          const trimmedExpectedOldLines = extractExpectedOldLines(trimmedLines);
          if (trimmedExpectedOldLines.length > 0) {
            const trimmedMatch = findUniqueClosestHunkMatch(
              originalLines,
              trimmedExpectedOldLines,
              targetStartIndex,
              cursor,
            );
            if (trimmedMatch.status !== "none") {
              match = trimmedMatch;
              effectiveLines = trimmedLines;
            }
          }
        }
      }

      if (match.status === "ambiguous") {
        const [firstCandidate, secondCandidate] = match.candidates;
        throw new PatchApplyError(
          "CONTEXT_MISMATCH",
          `Ambiguous hunk #${hunkIndex + 1} match in ${filePath}: equally close matches at lines ${firstCandidate + 1} and ${secondCandidate + 1} (offset ±${match.distance} from expected line ${targetStartIndex + 1})`,
          {
            filePath,
            hunkIndex,
            lineNumber: Math.max(1, targetStartIndex + 1),
            details: {
              expectedStartLine: targetStartIndex + 1,
              distance: match.distance,
              candidateLines: [firstCandidate + 1, secondCandidate + 1],
            },
          },
        );
      }

      if (match.status === "none") {
        throw new PatchApplyError(
          "CONTEXT_MISMATCH",
          `Context mismatch in ${filePath} for hunk #${hunkIndex + 1} near line ${Math.max(1, targetStartIndex + 1)}: no matching context found`,
          {
            filePath,
            hunkIndex,
            lineNumber: Math.max(1, targetStartIndex + 1),
            details: {
              expectedStartLine: targetStartIndex + 1,
              expectedOldLines,
            },
          },
        );
      }

      matchedStartIndex = match.startIndex;
      lastOffset = matchedStartIndex - expectedStartIndex;
    }

    // Copy untouched original lines before this hunk.
    while (cursor < matchedStartIndex) {
      outputLines.push(originalLines[cursor]!);
      cursor += 1;
    }

    let lastOutputLineInHunk: ParsedHunkLine | undefined;

    for (const hunkLine of effectiveLines) {
      if (hunkLine.kind === "context" || hunkLine.kind === "remove") {
        const actualLine = originalLines[cursor]!;
        if (hunkLine.kind === "context") {
          outputLines.push(actualLine);
          lastOutputLineInHunk = hunkLine;
        }
        cursor += 1;
      } else {
        outputLines.push(hunkLine.text);
        lastOutputLineInHunk = hunkLine;
      }
    }

    if (cursor === originalLines.length && lastOutputLineInHunk) {
      lastHunkTouchedEof = true;
      outputHasTrailingNewline = !lastOutputLineInHunk.noNewlineAtEof;
    }
  }

  // Copy remaining lines after the final hunk.
  while (cursor < originalLines.length) {
    outputLines.push(originalLines[cursor]!);
    cursor += 1;
    lastHunkTouchedEof = false;
  }

  if (outputLines.length === 0) {
    return "";
  }

  const finalTrailingNewline = lastHunkTouchedEof
    ? outputHasTrailingNewline
    : isNewFile
      ? outputHasTrailingNewline
      : originalHasTrailingNewline;

  return `${outputLines.join("\n")}${finalTrailingNewline ? "\n" : ""}`;
}

/**
 * Pure-TypeScript unified diff applier for in-memory repository trees.
 *
 * Supports edits, creations (`/dev/null` -> `b/...`), and deletions (`a/...` -> `/dev/null`).
 * Rejects path traversal, absolute paths, context mismatches, and unpacked trees
 * exceeding `MAX_UNPACKED_TREE_BYTES` (25 MB per ADR-008).
 */
export function applyUnifiedDiffToFiles(
  files: Readonly<Record<string, string>>,
  unifiedDiff: string,
  options: ApplyUnifiedDiffOptions = {},
): ApplyUnifiedDiffResult {
  const maxTreeBytes = options.maxTreeBytes ?? MAX_UNPACKED_TREE_BYTES;

  const initialBytes = measureTreeBytes(files);
  if (initialBytes > maxTreeBytes) {
    throw new PatchApplyError(
      "TREE_SIZE_EXCEEDED",
      `Unpacked repository tree size (${initialBytes} bytes) exceeds limit of ${maxTreeBytes} bytes`,
      { details: { bytes: initialBytes, maxTreeBytes } },
    );
  }

  const patches = parseUnifiedDiff(unifiedDiff);
  const nextFiles: Record<string, string> = { ...files };
  const filesModified: string[] = [];
  const filesCreated: string[] = [];
  const filesDeleted: string[] = [];
  const touchedSet = new Set<string>();

  const recordModified = (path: string) => {
    if (!touchedSet.has(path)) {
      touchedSet.add(path);
      filesModified.push(path);
    }
  };

  for (const patch of patches) {
    // File creation: --- /dev/null, +++ b/<path>
    if (patch.oldPath === null && patch.newPath !== null) {
      if (Object.hasOwn(nextFiles, patch.newPath)) {
        throw new PatchApplyError(
          "FILE_ALREADY_EXISTS",
          `Cannot create file that already exists: ${patch.newPath}`,
          { filePath: patch.newPath },
        );
      }

      const content = applyHunksToLines(patch.newPath, [], false, patch.hunks, true);
      nextFiles[patch.newPath] = content;
      filesCreated.push(patch.newPath);
      recordModified(patch.newPath);
      continue;
    }

    // File deletion: --- a/<path>, +++ /dev/null
    if (patch.oldPath !== null && patch.newPath === null) {
      if (!Object.hasOwn(nextFiles, patch.oldPath)) {
        throw new PatchApplyError(
          "FILE_NOT_FOUND",
          `Cannot delete file that does not exist: ${patch.oldPath}`,
          { filePath: patch.oldPath },
        );
      }

      const { lines, hasTrailingNewline } = splitContentLines(nextFiles[patch.oldPath]!);
      const remaining = applyHunksToLines(
        patch.oldPath,
        lines,
        hasTrailingNewline,
        patch.hunks,
        false,
      );
      if (remaining.length > 0) {
        throw new PatchApplyError(
          "CONTEXT_MISMATCH",
          `Deletion patch for ${patch.oldPath} did not remove all file contents`,
          { filePath: patch.oldPath },
        );
      }

      delete nextFiles[patch.oldPath];
      filesDeleted.push(patch.oldPath);
      recordModified(patch.oldPath);
      continue;
    }

    // File modification (or rename-with-edit): --- a/<oldPath>, +++ b/<newPath>
    const sourcePath = patch.oldPath!;
    const targetPath = patch.newPath!;

    if (!Object.hasOwn(nextFiles, sourcePath)) {
      throw new PatchApplyError(
        "FILE_NOT_FOUND",
        `Cannot patch file that does not exist: ${sourcePath}`,
        { filePath: sourcePath },
      );
    }

    const { lines, hasTrailingNewline } = splitContentLines(nextFiles[sourcePath]!);
    const updatedContent = applyHunksToLines(
      targetPath,
      lines,
      hasTrailingNewline,
      patch.hunks,
      false,
    );

    if (sourcePath !== targetPath) {
      delete nextFiles[sourcePath];
      recordModified(sourcePath);
    }
    nextFiles[targetPath] = updatedContent;
    recordModified(targetPath);
  }

  const totalBytes = measureTreeBytes(nextFiles);
  if (totalBytes > maxTreeBytes) {
    throw new PatchApplyError(
      "TREE_SIZE_EXCEEDED",
      `Patched repository tree size (${totalBytes} bytes) exceeds limit of ${maxTreeBytes} bytes`,
      { details: { bytes: totalBytes, maxTreeBytes } },
    );
  }

  return {
    files: nextFiles,
    filesModified,
    filesCreated,
    filesDeleted,
    totalBytes,
  };
}
