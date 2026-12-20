import { z } from "zod";

/**
 * 25 MB unpacked tree safety cap to stay comfortably inside Workers' 128 MB
 * isolate limit and Artifacts' 32 MB/repo free-tier ceiling (ADR-008).
 */
export const MAX_UNPACKED_TREE_BYTES = 25 * 1024 * 1024;

export const DEFAULT_WRITE_TOKEN_TTL_SECONDS = 300;

export const ARTIFACTS_WRITE_TOKEN_OPS = 0.2;

export const DEFAULT_PATCH_AUTHOR = {
  name: "Juryrigg",
  email: "bot@juryrigg.dev",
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

const gitBranchSchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine((value) => !/\s/.test(value), "Git branch must not contain whitespace")
  .refine((value) => !value.includes(".."), "Git branch must not contain '..'")
  .refine((value) => !value.includes("//"), "Git branch must not contain '//'")
  .refine(
    (value) => !value.startsWith("/") && !value.endsWith("/"),
    "Git branch must not start or end with '/'",
  )
  .refine((value) => !value.endsWith(".lock"), "Git branch must not end with '.lock'");

const httpUrlSchema = z
  .url()
  .refine(
    (url) => url.startsWith("https://") || url.startsWith("http://"),
    "URL must use http or https protocol",
  );

export const gitPatchAuthorSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .refine((value) => !/[\r\n]/.test(value), "Author name must not contain line breaks"),
  email: z
    .string()
    .trim()
    .min(3)
    .max(320)
    .refine((value) => !/[\r\n\s]/.test(value), "Author email must not contain whitespace")
    .refine((value) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value), "Must be a valid email"),
});

export type GitPatchAuthor = z.infer<typeof gitPatchAuthorSchema>;

export const gitPatchCommitInfoSchema = z.strictObject({
  branchName: gitBranchSchema,
  commitSha: z.string().trim().min(7).max(64),
  filesModified: z.array(z.string().min(1)).min(1),
});

export type GitPatchCommitInfo = z.infer<typeof gitPatchCommitInfoSchema>;

export const executeApprovedPatchInputSchema = z.strictObject({
  incidentId: z.string().trim().min(1).max(128),
  owner: repoIdentifierSchema,
  repo: repoIdentifierSchema,
  baseBranch: gitBranchSchema,
  defaultBranch: gitBranchSchema.default("main"),
  unifiedDiff: z.string().min(1),
  diagnosisSummary: z.string().trim().min(1).max(10_000),
  commitTitle: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .refine((value) => !/[\r\n]/.test(value), "Commit title must not contain line breaks")
    .optional(),
  prTitle: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .refine((value) => !/[\r\n]/.test(value), "PR title must not contain line breaks")
    .optional(),
  existingPrBranch: gitBranchSchema.optional(),
  existingPrNumber: z.number().int().positive().optional(),
  author: gitPatchAuthorSchema.optional(),
  writeTokenTtlSeconds: z
    .number()
    .int()
    .positive()
    .max(3600)
    .default(DEFAULT_WRITE_TOKEN_TTL_SECONDS),
  maxTreeBytes: z
    .number()
    .int()
    .positive()
    .max(MAX_UNPACKED_TREE_BYTES)
    .default(MAX_UNPACKED_TREE_BYTES),
});

export type ExecuteApprovedPatchInput = z.input<typeof executeApprovedPatchInputSchema>;
export type ParsedExecuteApprovedPatchInput = z.output<typeof executeApprovedPatchInputSchema>;

export const patchExecutionResultSchema = z.strictObject({
  branchName: gitBranchSchema,
  commitSha: z.string().trim().min(7).max(64),
  filesModified: z.array(z.string().min(1)).min(1),
  prNumber: z.number().int().positive(),
  prUrl: httpUrlSchema,
  teardownCompleted: z.boolean(),
  teardownError: z.string().min(1).optional(),
});

export type PatchExecutionResult = z.infer<typeof patchExecutionResultSchema>;
