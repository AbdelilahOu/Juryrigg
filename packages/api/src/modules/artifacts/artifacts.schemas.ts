import { z } from "zod";

export const ARTIFACTS_READ_FILE_OPS = 0.01;

export const DEFAULT_INSPECT_LIMITS = {
  maxFiles: 8,
  maxBytesPerFile: 32_768,
  maxTotalBytes: 128_000,
} as const;

const repoIdentifierSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(
    /^[a-zA-Z0-9._-]+$/,
    "Must contain only alphanumeric characters, dots, hyphens, or underscores",
  )
  .refine((value) => value !== "." && value !== "..", "Must not be a relative path segment");

const gitRefSchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine((value) => !/\s/.test(value), "Git ref must not contain whitespace")
  .refine((value) => !value.includes(".."), "Git ref must not contain '..'");

export const artifactRepoRefSchema = z.strictObject({
  owner: repoIdentifierSchema,
  repo: repoIdentifierSchema,
  ref: gitRefSchema,
});

export type ArtifactRepoRef = z.infer<typeof artifactRepoRefSchema>;

export const fileSnippetSchema = z.strictObject({
  path: z.string().min(1),
  content: z.string(),
  truncated: z.boolean(),
  byteSize: z.number().int().nonnegative(),
});

export type FileSnippet = z.infer<typeof fileSnippetSchema>;

export const inspectCodeLimitsSchema = z.strictObject({
  maxFiles: z.number().int().positive().default(DEFAULT_INSPECT_LIMITS.maxFiles),
  maxBytesPerFile: z.number().int().positive().default(DEFAULT_INSPECT_LIMITS.maxBytesPerFile),
  maxTotalBytes: z.number().int().positive().default(DEFAULT_INSPECT_LIMITS.maxTotalBytes),
});

export type InspectCodeLimitsInput = z.input<typeof inspectCodeLimitsSchema>;
export type InspectCodeLimits = z.output<typeof inspectCodeLimitsSchema>;

export const inspectIncidentCodeInputSchema = z.strictObject({
  repo: artifactRepoRefSchema,
  errorMessage: z.string().optional(),
  stackTrace: z.string().optional(),
  changedFiles: z.array(z.string()).default([]),
  candidatePaths: z.array(z.string()).default([]),
});

export type InspectIncidentCodeInput = z.input<typeof inspectIncidentCodeInputSchema>;
export type ParsedInspectIncidentCodeInput = z.output<typeof inspectIncidentCodeInputSchema>;

export const inspectIncidentCodeResultSchema = z.strictObject({
  files: z.array(fileSnippetSchema),
  filesReadCount: z.number().int().nonnegative(),
  skippedPaths: z.array(z.string()),
  estimatedOps: z.number().nonnegative(),
});

export type InspectIncidentCodeResult = z.infer<typeof inspectIncidentCodeResultSchema>;
