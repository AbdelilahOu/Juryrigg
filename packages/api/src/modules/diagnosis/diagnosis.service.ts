import { applyUnifiedDiffToFiles, PatchApplyError } from "../patching/diff-apply";
import {
  DEFAULT_WORKERS_AI_MODEL,
  DiagnosisAiResponseError,
  type WorkersAiPort,
} from "./diagnosis.ports";
import {
  diagnosisContextSchema,
  pass1VerificationResultSchema,
  pass2PatchResultSchema,
  twoPassDiagnosisResultSchema,
  type DiagnosisContext,
  type ParsedDiagnosisContext,
  type Pass1VerificationResult,
  type TwoPassDiagnosisResult,
} from "./diagnosis.schemas";

export const DEFAULT_MAX_PROMPT_CHARS = 24_000;
export const DEFAULT_MAX_STACK_TRACE_CHARS = 4_000;
export const DEFAULT_MAX_SNIPPET_CHARS = 6_000;
export const DEFAULT_MAX_SNIPPETS = 8;

const TRUNCATION_MARKER = "\n... [truncated]";
const REDACTED_MARKER = "[REDACTED]";

const PASS1_SYSTEM_PROMPT = [
  "You are Juryrigg Pass 1: a strict production incident triage engineer.",
  "Your job is to determine whether the incident is caused by a real bug in the service's source code",
  "versus a transient network blip, upstream/third-party outage, rate limit, or infrastructure timeout.",
  "Respond ONLY with a single JSON object matching this exact schema (no extra keys):",
  '{ "isCodeBug": boolean, "confidence": "low" | "medium" | "high", "reasoning": string, "suspectedFiles": string[] }',
  "Set isCodeBug to false when the evidence points to transient external failures or lacks a code defect.",
].join("\n");

const PASS2_SYSTEM_PROMPT = [
  "You are Juryrigg Pass 2: a senior software engineer generating minimal, safe production patches.",
  "Produce the smallest unified diff that fixes the confirmed code bug without refactoring unrelated code.",
  "Never modify secrets, .env files, or CI/CD workflows unless explicitly instructed.",
  "Respond ONLY with a single JSON object matching this exact schema (no extra keys):",
  '{ "summary": string, "unifiedDiff": string, "affectedFiles": string[] }',
  "The unifiedDiff must use standard unified diff headers (--- a/<path>, +++ b/<path>, @@ -l,s +l,s @@) with accurate 1-indexed hunk line numbers matching the provided source snippets.",
  "CRITICAL: Copy every context (' ') line and removed ('-') line verbatim character-for-character from the provided source files, preserving exact indentation, quotes, whitespace, and single-line formatting.",
  "NEVER wrap, split, reformat, or paraphrase unchanged lines inside diff context (' ') or removed ('-') lines, and do NOT copy the snippet line-number prefixes (e.g. '12 | ') into unifiedDiff lines.",
].join("\n");

const HUNK_HEADER_REGEX = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@(?: .*)?$/;
const SENSITIVE_EXTENSION_REGEX = /\.(?:pem|key|p12|pfx|jks)$/i;
const SENSITIVE_BASENAME_REGEX =
  /^(?:\.env(?:\..+)?|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|\.?secrets?(?:\..+)?|credentials?(?:\..+)?)$/i;
const SENSITIVE_SEGMENT_REGEX = /(?:^|[._-])(?:secrets?|credentials?)(?:$|[._-])/i;

export interface DiagnosisDependencies {
  ai: WorkersAiPort;
}

export interface DiagnosisPromptBudget {
  maxPromptChars?: number;
  maxStackTraceChars?: number;
  maxSnippetChars?: number;
  maxSnippets?: number;
}

export interface RunTwoPassDiagnosisOptions extends DiagnosisPromptBudget {
  model?: string;
  /**
   * Relative repo paths for sensitive files (e.g. `.github/workflows/ci.yml`) that are
   * explicitly targeted and allowed to be modified by Pass 2.
   */
  allowedSensitivePaths?: readonly string[];
}

export interface ValidateUnifiedDiffOptions {
  allowedSensitivePaths?: readonly string[];
}

export interface ValidatedUnifiedDiff {
  normalizedDiff: string;
  affectedFiles: string[];
}

/**
 * Redacts credentials, tokens, and private keys before text is sent to Workers AI.
 */
export function redactSecrets(text: string): string {
  return text
    .replace(
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
      REDACTED_MARKER,
    )
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${REDACTED_MARKER}`)
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{10,}\b/g, REDACTED_MARKER)
    .replace(/\bgithub_pat_[A-Za-z0-9_]{10,}\b/g, REDACTED_MARKER)
    .replace(
      /\b(?:sk_live|sk_test|pk_live|pk_test|xoxb|xoxp|xoxa|AKIA|ASIA)[A-Za-z0-9_-]{8,}\b/g,
      REDACTED_MARKER,
    )
    .replace(/(https?:\/\/)([^/\s:@]+):([^/\s@]+)@/gi, `$1${REDACTED_MARKER}:${REDACTED_MARKER}@`)
    .replace(
      /(\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|client[_-]?secret|webhook[_-]?secret|signing[_-]?key|private[_-]?key|password|passwd|secret|token|authorization)\s*[:=]\s*["']?)([^\s"',;&]+)/gi,
      `$1${REDACTED_MARKER}`,
    );
}

function truncateToBudget(text: string, maxChars: number): string {
  if (maxChars <= 0) {
    return "";
  }
  if (text.length <= maxChars) {
    return text;
  }
  if (maxChars <= TRUNCATION_MARKER.length) {
    return text.slice(0, maxChars);
  }
  return `${text.slice(0, maxChars - TRUNCATION_MARKER.length)}${TRUNCATION_MARKER}`;
}

function normalizeRepoPath(rawPath: string): string {
  const withoutTimestamp = rawPath.split("\t")[0]?.trim() ?? "";
  return withoutTimestamp.replace(/^\.\//, "");
}

function assertSafeRepoPath(path: string): void {
  if (path.length === 0) {
    throw new DiagnosisAiResponseError("INVALID_DIFF", "Unified diff contains an empty file path.");
  }
  if (
    path.includes("\0") ||
    path.includes("\\") ||
    path.startsWith("/") ||
    /^[A-Za-z]:/.test(path)
  ) {
    throw new DiagnosisAiResponseError(
      "INVALID_DIFF",
      `Unified diff contains an invalid or absolute path: ${path}`,
    );
  }
  const segments = path.split("/");
  if (segments.some((segment) => segment === ".." || segment === ".")) {
    throw new DiagnosisAiResponseError(
      "INVALID_DIFF",
      `Unified diff contains path traversal: ${path}`,
    );
  }
}

/**
 * Returns true if a repo-relative path points to a sensitive file
 * (`.env*`, secrets/credentials, private keys, or `.github/workflows/*`).
 */
export function isSensitiveFilePath(rawPath: string): boolean {
  const normalized = normalizeRepoPath(rawPath);
  if (/^\.github\/workflows\//i.test(normalized)) {
    return true;
  }

  const segments = normalized.split("/");
  const basename = segments.at(-1) ?? "";

  if (SENSITIVE_BASENAME_REGEX.test(basename) || SENSITIVE_EXTENSION_REGEX.test(basename)) {
    return true;
  }

  return segments.some((segment) => SENSITIVE_SEGMENT_REGEX.test(segment));
}

function assertAllowedFilePath(path: string, allowedSensitiveSet: ReadonlySet<string>): void {
  assertSafeRepoPath(path);
  if (isSensitiveFilePath(path) && !allowedSensitiveSet.has(path)) {
    throw new DiagnosisAiResponseError(
      "SENSITIVE_FILE_MODIFICATION",
      `Patch attempts to modify sensitive file "${path}" without explicit targeting.`,
    );
  }
}

function parseHeaderPath(line: string, expectedPrefix: "a/" | "b/"): string | null {
  const rawTarget = line.slice(4);
  const cleaned = normalizeRepoPath(rawTarget);
  if (cleaned === "/dev/null") {
    return null;
  }
  if (!cleaned.startsWith(expectedPrefix)) {
    throw new DiagnosisAiResponseError(
      "INVALID_DIFF",
      `Unified diff header "${line}" must use "${expectedPrefix}" prefix or /dev/null.`,
    );
  }
  return cleaned.slice(expectedPrefix.length);
}

/**
 * Validates that a Pass 2 unified diff is non-empty, syntactically well-formed
 * (`--- a/...`, `+++ b/...`, `@@ ... @@` hunks with actual +/- changes), and does
 * not touch unsafe or unapproved sensitive file paths.
 */
export function validateUnifiedDiff(
  unifiedDiff: string,
  options: ValidateUnifiedDiffOptions = {},
): ValidatedUnifiedDiff {
  const normalizedDiff = unifiedDiff.replace(/\r\n/g, "\n").trim();
  if (normalizedDiff.length === 0) {
    throw new DiagnosisAiResponseError("INVALID_DIFF", "Unified diff must not be empty.");
  }

  const allowedSensitiveSet = new Set(
    (options.allowedSensitivePaths ?? []).map((entry) => normalizeRepoPath(entry)),
  );

  const lines = normalizedDiff.split("\n");
  const affectedFiles: string[] = [];
  const seenFiles = new Set<string>();

  let index = 0;
  let filePatchCount = 0;

  while (index < lines.length) {
    const line = lines[index] ?? "";

    if (
      line.startsWith("diff --git ") ||
      line.startsWith("index ") ||
      line.startsWith("new file mode ") ||
      line.startsWith("deleted file mode ") ||
      line.startsWith("old mode ") ||
      line.startsWith("new mode ") ||
      line.trim().length === 0
    ) {
      index += 1;
      continue;
    }

    if (!line.startsWith("--- ")) {
      throw new DiagnosisAiResponseError(
        "INVALID_DIFF",
        `Unexpected line in unified diff before file header: "${line}"`,
      );
    }

    const nextLine = lines[index + 1];
    if (nextLine === undefined || !nextLine.startsWith("+++ ")) {
      throw new DiagnosisAiResponseError(
        "INVALID_DIFF",
        `Missing "+++ b/..." header after "${line}".`,
      );
    }

    const oldPath = parseHeaderPath(line, "a/");
    const newPath = parseHeaderPath(nextLine, "b/");

    if (oldPath === null && newPath === null) {
      throw new DiagnosisAiResponseError(
        "INVALID_DIFF",
        "Unified diff cannot have both --- /dev/null and +++ /dev/null.",
      );
    }

    if (oldPath !== null) {
      assertAllowedFilePath(oldPath, allowedSensitiveSet);
    }
    if (newPath !== null) {
      assertAllowedFilePath(newPath, allowedSensitiveSet);
    }

    const targetPath = newPath ?? oldPath;
    if (targetPath !== null && !seenFiles.has(targetPath)) {
      seenFiles.add(targetPath);
      affectedFiles.push(targetPath);
    }

    filePatchCount += 1;
    index += 2;

    let hunkCount = 0;
    let changeLineCount = 0;

    while (index < lines.length) {
      const hunkStart = lines[index] ?? "";
      if (hunkStart.startsWith("diff --git ") || hunkStart.startsWith("--- ")) {
        break;
      }

      if (!HUNK_HEADER_REGEX.test(hunkStart)) {
        throw new DiagnosisAiResponseError(
          "INVALID_DIFF",
          `Expected unified diff hunk header "@@ -l,s +l,s @@", received: "${hunkStart}"`,
        );
      }

      hunkCount += 1;
      index += 1;

      let hunkHasBodyLine = false;
      while (index < lines.length) {
        const bodyLine = lines[index] ?? "";
        if (
          bodyLine.startsWith("@@ ") ||
          bodyLine.startsWith("diff --git ") ||
          bodyLine.startsWith("--- ")
        ) {
          break;
        }

        if (
          bodyLine.startsWith("+") ||
          bodyLine.startsWith("-") ||
          bodyLine.startsWith(" ") ||
          bodyLine === "\\ No newline at end of file"
        ) {
          hunkHasBodyLine = true;
          if (
            (bodyLine.startsWith("+") && !bodyLine.startsWith("+++ ")) ||
            (bodyLine.startsWith("-") && !bodyLine.startsWith("--- "))
          ) {
            changeLineCount += 1;
          }
          index += 1;
          continue;
        }

        throw new DiagnosisAiResponseError(
          "INVALID_DIFF",
          `Invalid line inside unified diff hunk: "${bodyLine}"`,
        );
      }

      if (!hunkHasBodyLine) {
        throw new DiagnosisAiResponseError(
          "INVALID_DIFF",
          "Unified diff hunk contains no body lines.",
        );
      }
    }

    if (hunkCount === 0) {
      throw new DiagnosisAiResponseError(
        "INVALID_DIFF",
        `File patch for "${targetPath ?? "unknown"}" has no @@ hunks.`,
      );
    }

    if (changeLineCount === 0) {
      throw new DiagnosisAiResponseError(
        "INVALID_DIFF",
        `File patch for "${targetPath ?? "unknown"}" contains no added or removed lines.`,
      );
    }
  }

  if (filePatchCount === 0 || affectedFiles.length === 0) {
    throw new DiagnosisAiResponseError(
      "INVALID_DIFF",
      "Unified diff does not contain any valid file patches.",
    );
  }

  return { normalizedDiff, affectedFiles };
}

function formatSnippetWithLineNumbers(content: string, startLine = 1): string {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  const maxLineNumber = startLine + lines.length - 1;
  const width = String(maxLineNumber).length;
  return lines
    .map((line, index) => `${String(startLine + index).padStart(width, " ")} | ${line}`)
    .join("\n");
}

function buildContextSection(
  context: ParsedDiagnosisContext,
  budget: Required<DiagnosisPromptBudget>,
  options: { includeLineNumbers?: boolean } = {},
): string {
  const sections: string[] = [
    `Service: ${redactSecrets(context.serviceName)}`,
    `Source: ${context.source}`,
    `Incident Title: ${redactSecrets(context.title)}`,
    `Error Message: ${redactSecrets(context.errorMessage)}`,
  ];

  if (context.stackTrace && context.stackTrace.trim().length > 0) {
    const redactedStack = redactSecrets(context.stackTrace.trim());
    sections.push(`Stack Trace:\n${truncateToBudget(redactedStack, budget.maxStackTraceChars)}`);
  }

  const limitedSnippets = context.fileSnippets.slice(0, budget.maxSnippets);
  if (limitedSnippets.length > 0) {
    const renderedSnippets = limitedSnippets.map((snippet) => {
      const lineRange =
        snippet.startLine !== undefined && snippet.endLine !== undefined
          ? ` (lines ${snippet.startLine}-${snippet.endLine})`
          : snippet.startLine !== undefined
            ? ` (from line ${snippet.startLine})`
            : "";
      const redactedContent = redactSecrets(snippet.content);
      const formattedContent = options.includeLineNumbers
        ? formatSnippetWithLineNumbers(redactedContent, snippet.startLine ?? 1)
        : redactedContent;
      const safeContent = truncateToBudget(formattedContent, budget.maxSnippetChars);
      return `--- File: ${snippet.path}${lineRange} ---\n${safeContent}`;
    });
    sections.push(`Source File Snippets:\n${renderedSnippets.join("\n\n")}`);
  }

  return sections.join("\n\n");
}

function resolvePromptBudget(options: DiagnosisPromptBudget): Required<DiagnosisPromptBudget> {
  const maxPromptChars = options.maxPromptChars ?? DEFAULT_MAX_PROMPT_CHARS;
  const maxStackTraceChars = options.maxStackTraceChars ?? DEFAULT_MAX_STACK_TRACE_CHARS;
  const maxSnippetChars = options.maxSnippetChars ?? DEFAULT_MAX_SNIPPET_CHARS;
  const maxSnippets = options.maxSnippets ?? DEFAULT_MAX_SNIPPETS;

  if (!Number.isInteger(maxPromptChars) || maxPromptChars <= 0) {
    throw new RangeError(`maxPromptChars must be a positive integer, received ${maxPromptChars}`);
  }
  if (!Number.isInteger(maxStackTraceChars) || maxStackTraceChars <= 0) {
    throw new RangeError(
      `maxStackTraceChars must be a positive integer, received ${maxStackTraceChars}`,
    );
  }
  if (!Number.isInteger(maxSnippetChars) || maxSnippetChars <= 0) {
    throw new RangeError(`maxSnippetChars must be a positive integer, received ${maxSnippetChars}`);
  }
  if (!Number.isInteger(maxSnippets) || maxSnippets < 0) {
    throw new RangeError(`maxSnippets must be a non-negative integer, received ${maxSnippets}`);
  }

  return {
    maxPromptChars,
    maxStackTraceChars,
    maxSnippetChars,
    maxSnippets,
  };
}

function buildPass1UserPrompt(
  context: ParsedDiagnosisContext,
  budget: Required<DiagnosisPromptBudget>,
): string {
  const body = [
    "Analyze the following incident and determine if it is a real code bug or a transient/external failure.",
    buildContextSection(context, budget),
  ].join("\n\n");

  return truncateToBudget(body, budget.maxPromptChars);
}

function buildPass2RetryFeedback(error: PatchApplyError): string {
  const details: string[] = [
    "Previous Pass 2 Diff Validation Failed (Retry Attempt 2 of 2):",
    `Dry-run patch application failed with ${error.code}: ${error.message}`,
  ];

  const expectedOldLines = error.details?.expectedOldLines;
  if (Array.isArray(expectedOldLines) && expectedOldLines.length > 0) {
    const preview = expectedOldLines
      .slice(0, 12)
      .map((line) => `  ${String(line)}`)
      .join("\n");
    details.push(`Lines that failed to match the source file:\n${preview}`);
  }

  details.push(
    "Fix the unifiedDiff so every context (' ') and removed ('-') line is copied verbatim character-for-character from the provided source file snippets (never wrap/reformat unchanged lines and omit the 'N | ' line-number prefixes).",
  );

  return redactSecrets(details.join("\n"));
}

function buildPass2UserPrompt(
  context: ParsedDiagnosisContext,
  pass1: Pass1VerificationResult,
  budget: Required<DiagnosisPromptBudget>,
  retryError?: PatchApplyError,
): string {
  const pass1Summary = [
    "Pass 1 Verification Findings:",
    `Confidence: ${pass1.confidence}`,
    `Reasoning: ${redactSecrets(pass1.reasoning)}`,
    `Suspected Files: ${pass1.suspectedFiles.length > 0 ? pass1.suspectedFiles.join(", ") : "none listed"}`,
  ].join("\n");

  const parts = [
    "Generate a minimal unified diff and plain-English summary to fix the confirmed code bug below.",
    "Source snippets below are prefixed with 1-indexed line numbers ('N | ') for accurate @@ hunk headers. Copy all context (' ') and removed ('-') lines verbatim character-for-character without the 'N | ' prefix and without wrapping or reformatting unchanged lines.",
  ];

  if (retryError) {
    parts.push(buildPass2RetryFeedback(retryError));
  }

  parts.push(pass1Summary, buildContextSection(context, budget, { includeLineNumbers: true }));

  return truncateToBudget(parts.join("\n\n"), budget.maxPromptChars);
}

interface FilePatchSection {
  readonly oldPath: string | null;
  readonly newPath: string | null;
  readonly text: string;
}

function splitValidatedDiffIntoFileSections(normalizedDiff: string): FilePatchSection[] {
  const lines = normalizedDiff.split("\n");
  const sections: FilePatchSection[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (!line.startsWith("--- ")) {
      index += 1;
      continue;
    }

    const startIndex = index;
    const oldPath = parseHeaderPath(line, "a/");
    const nextLine = lines[index + 1] ?? "";
    const newPath = parseHeaderPath(nextLine, "b/");
    index += 2;

    while (index < lines.length) {
      const current = lines[index] ?? "";
      if (current.startsWith("diff --git ") || current.startsWith("--- ")) {
        break;
      }
      index += 1;
    }

    sections.push({
      oldPath,
      newPath,
      text: lines.slice(startIndex, index).join("\n"),
    });
  }

  return sections;
}

function buildInMemoryFilesForDryRun(
  fileSnippets: ParsedDiagnosisContext["fileSnippets"],
): Record<string, string> {
  const counts = new Map<string, number>();
  for (const snippet of fileSnippets) {
    const path = normalizeRepoPath(snippet.path);
    counts.set(path, (counts.get(path) ?? 0) + 1);
  }

  const files: Record<string, string> = {};
  for (const snippet of fileSnippets) {
    const path = normalizeRepoPath(snippet.path);
    if (counts.get(path) !== 1) {
      continue;
    }
    const normalizedContent = snippet.content.replace(/\r\n/g, "\n");
    if (snippet.startLine !== undefined && snippet.startLine > 1) {
      const padding = Array.from({ length: snippet.startLine - 1 }, () => "\0__SNIPPET_PAD__").join(
        "\n",
      );
      files[path] = `${padding}\n${normalizedContent}`;
    } else {
      files[path] = normalizedContent;
    }
  }

  return files;
}

type DryRunValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: PatchApplyError };

function dryRunValidateUnifiedDiff(
  normalizedDiff: string,
  fileSnippets: ParsedDiagnosisContext["fileSnippets"],
): DryRunValidationResult {
  const inMemoryFiles = buildInMemoryFilesForDryRun(fileSnippets);
  if (Object.keys(inMemoryFiles).length === 0) {
    return { ok: true };
  }

  const sections = splitValidatedDiffIntoFileSections(normalizedDiff);
  const applicableSections = sections.filter(
    (section) => section.oldPath !== null && Object.hasOwn(inMemoryFiles, section.oldPath),
  );

  if (applicableSections.length === 0) {
    return { ok: true };
  }

  const diffToApply = applicableSections.map((section) => section.text).join("\n");

  try {
    applyUnifiedDiffToFiles(inMemoryFiles, diffToApply);
    return { ok: true };
  } catch (error) {
    if (error instanceof PatchApplyError) {
      return { ok: false, error };
    }
    throw error;
  }
}

function validatePass2PatchOutput(
  pass2Raw: { summary: string; unifiedDiff: string; affectedFiles: string[] },
  options: RunTwoPassDiagnosisOptions,
): ValidatedUnifiedDiff {
  const validatedDiff = validateUnifiedDiff(pass2Raw.unifiedDiff, {
    allowedSensitivePaths: options.allowedSensitivePaths,
  });

  const allowedSensitiveSet = new Set(
    (options.allowedSensitivePaths ?? []).map((entry) => normalizeRepoPath(entry)),
  );
  const normalizedAffectedFiles = pass2Raw.affectedFiles.map((filePath) => {
    const normalized = normalizeRepoPath(filePath);
    assertAllowedFilePath(normalized, allowedSensitiveSet);
    return normalized;
  });

  const declaredSet = new Set(normalizedAffectedFiles);
  const diffSet = new Set(validatedDiff.affectedFiles);

  if (
    declaredSet.size !== diffSet.size ||
    validatedDiff.affectedFiles.some((filePath) => !declaredSet.has(filePath))
  ) {
    throw new DiagnosisAiResponseError(
      "INVALID_DIFF",
      "Pass 2 affectedFiles does not match the files modified in unifiedDiff.",
    );
  }

  return validatedDiff;
}

/**
 * Executes the two-pass Workers AI diagnosis pipeline (ADR-006):
 * - Pass 1 verifies whether the incident is a real code bug vs transient blip.
 * - Pass 2 runs ONLY when Pass 1 confirms `isCodeBug === true`, generating a
 *   validated minimal unified diff and plain-English explanation.
 * - When source file snippets are available for the diff's target files, Pass 2
 *   dry-run validates the diff in memory with `applyUnifiedDiffToFiles`, retrying
 *   once with the exact `PatchApplyError` feedback before failing closed.
 */
export async function runTwoPassDiagnosis(
  rawContext: DiagnosisContext,
  deps: DiagnosisDependencies,
  options: RunTwoPassDiagnosisOptions = {},
): Promise<TwoPassDiagnosisResult> {
  const context = diagnosisContextSchema.parse(rawContext);
  const model = options.model ?? DEFAULT_WORKERS_AI_MODEL;
  const budget = resolvePromptBudget(options);

  const pass1UserPrompt = buildPass1UserPrompt(context, budget);
  const pass1 = await deps.ai.runStructuredPrompt({
    model,
    systemPrompt: PASS1_SYSTEM_PROMPT,
    userPrompt: pass1UserPrompt,
    schema: pass1VerificationResultSchema,
    temperature: 0,
  });

  if (!pass1.isCodeBug) {
    return twoPassDiagnosisResultSchema.parse({
      model,
      pass1,
      skippedPatchReason:
        "Pass 1 classified the incident as a transient or non-code failure; patch generation skipped.",
    });
  }

  let lastDryRunError: PatchApplyError | undefined;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const pass2UserPrompt = buildPass2UserPrompt(context, pass1, budget, lastDryRunError);
    const pass2Raw = await deps.ai.runStructuredPrompt({
      model,
      systemPrompt: PASS2_SYSTEM_PROMPT,
      userPrompt: pass2UserPrompt,
      schema: pass2PatchResultSchema,
      temperature: 0,
    });

    const validatedDiff = validatePass2PatchOutput(pass2Raw, options);
    const dryRun = dryRunValidateUnifiedDiff(validatedDiff.normalizedDiff, context.fileSnippets);

    if (dryRun.ok) {
      return twoPassDiagnosisResultSchema.parse({
        model,
        pass1,
        pass2: {
          summary: pass2Raw.summary,
          unifiedDiff: validatedDiff.normalizedDiff,
          affectedFiles: validatedDiff.affectedFiles,
        },
      });
    }

    lastDryRunError = dryRun.error;
  }

  return twoPassDiagnosisResultSchema.parse({
    model,
    pass1,
    skippedPatchReason: `Pass 2 generated a diff that failed dry-run validation after retry: ${lastDryRunError?.message ?? "unknown patch apply error"}`,
  });
}
