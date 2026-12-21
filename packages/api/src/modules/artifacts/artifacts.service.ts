import type { ArtifactsReaderPort } from "./artifacts.ports";
import {
  ARTIFACTS_READ_FILE_OPS,
  inspectCodeLimitsSchema,
  inspectIncidentCodeInputSchema,
  inspectIncidentCodeResultSchema,
  type FileSnippet,
  type InspectCodeLimitsInput,
  type InspectIncidentCodeInput,
  type InspectIncidentCodeResult,
} from "./artifacts.schemas";
import { collectCandidateFilePaths } from "./stack-files";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8");

function truncateUtf8(
  content: string,
  maxBytes: number,
): { content: string; byteSize: number; truncated: boolean } {
  const encoded = textEncoder.encode(content);
  if (encoded.byteLength <= maxBytes) {
    return {
      content,
      byteSize: encoded.byteLength,
      truncated: false,
    };
  }

  if (maxBytes <= 0) {
    return {
      content: "",
      byteSize: 0,
      truncated: true,
    };
  }

  let end = maxBytes;
  while (end > 0 && ((encoded[end] ?? 0) & 0xc0) === 0x80) {
    end -= 1;
  }

  const sliced = encoded.subarray(0, end);
  return {
    content: textDecoder.decode(sliced),
    byteSize: sliced.byteLength,
    truncated: true,
  };
}

function roundEstimatedOps(filesReadCount: number): number {
  return Number((filesReadCount * ARTIFACTS_READ_FILE_OPS).toFixed(4));
}

/**
 * Inspects candidate source files for an incident using read-only Artifacts file
 * reads (`reader.readFile()` only — never cloning).
 *
 * Enforces ADR-005 free-tier caps (`maxFiles`, `maxBytesPerFile`, `maxTotalBytes`),
 * skips missing or unsafe paths gracefully, and reports exact `filesReadCount` and
 * `estimatedOps` (`filesReadCount * 0.01`).
 */
export async function inspectIncidentCode(
  rawInput: InspectIncidentCodeInput,
  reader: ArtifactsReaderPort,
  rawLimits?: InspectCodeLimitsInput,
): Promise<InspectIncidentCodeResult> {
  const input = inspectIncidentCodeInputSchema.parse(rawInput);
  const limits = inspectCodeLimitsSchema.parse(rawLimits ?? {});

  const { paths: candidatePaths, rejectedPaths } = collectCandidateFilePaths({
    stackTrace: input.stackTrace,
    changedFiles: input.changedFiles,
    candidatePaths: input.candidatePaths,
  });

  const files: FileSnippet[] = [];
  const includedPaths = new Set<string>();
  const skippedPaths: string[] = [...rejectedPaths];
  const skippedSeen = new Set<string>(rejectedPaths);

  const errorTextParts = [input.errorMessage, input.stackTrace].filter(
    (part): part is string => typeof part === "string" && part.trim().length > 0,
  );
  const errorText = errorTextParts.length > 0 ? errorTextParts.join("\n") : undefined;

  const recordSkipped = (path: string) => {
    if (!skippedSeen.has(path)) {
      skippedSeen.add(path);
      skippedPaths.push(path);
    }
  };

  let filesReadCount = 0;
  let totalBytes = 0;

  for (const filePath of candidatePaths) {
    if (filesReadCount >= limits.maxFiles || totalBytes >= limits.maxTotalBytes) {
      recordSkipped(filePath);
      continue;
    }

    let resolvedPath = filePath;
    let rawContent = await reader.readFile(input.repo, filePath);
    filesReadCount += 1;

    if (rawContent === null && reader.resolvePath) {
      const candidateResolved = await reader.resolvePath(
        input.repo,
        filePath,
        errorText ? { errorText } : undefined,
      );
      if (candidateResolved && candidateResolved !== filePath) {
        if (includedPaths.has(candidateResolved)) {
          continue;
        }
        if (filesReadCount >= limits.maxFiles) {
          recordSkipped(filePath);
          continue;
        }
        const resolvedContent = await reader.readFile(input.repo, candidateResolved);
        filesReadCount += 1;
        if (resolvedContent !== null) {
          resolvedPath = candidateResolved;
          rawContent = resolvedContent;
        }
      }
    }

    if (rawContent === null) {
      recordSkipped(filePath);
      continue;
    }

    if (includedPaths.has(resolvedPath)) {
      continue;
    }

    const remainingTotalBytes = limits.maxTotalBytes - totalBytes;
    const effectiveMaxBytes = Math.min(limits.maxBytesPerFile, remainingTotalBytes);
    const snippet = truncateUtf8(rawContent, effectiveMaxBytes);

    totalBytes += snippet.byteSize;
    includedPaths.add(resolvedPath);
    files.push({
      path: resolvedPath,
      content: snippet.content,
      truncated: snippet.truncated,
      byteSize: snippet.byteSize,
    });
  }

  return inspectIncidentCodeResultSchema.parse({
    files,
    filesReadCount,
    skippedPaths,
    estimatedOps: roundEstimatedOps(filesReadCount),
  });
}
