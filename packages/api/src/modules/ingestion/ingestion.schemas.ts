import { z } from "zod";

const commitShaSchema = z.string().regex(/^[0-9a-fA-F]{7,40}$/, "Invalid Git commit SHA");

export const incidentSourceSchema = z.enum([
  "cloudflare_logpush",
  "github_pull_request",
  "github_check_run",
  "github_workflow_run",
]);

export type IncidentSource = z.infer<typeof incidentSourceSchema>;

export const cloudflareOutcomeSchema = z.enum([
  "ok",
  "exception",
  "exceededCpu",
  "exceededMemory",
  "scriptNotFound",
  "canceled",
  "responseStreamDisconnected",
  "unknown",
]);

export type CloudflareOutcome = z.infer<typeof cloudflareOutcomeSchema>;

export const cloudflareExceptionSchema = z.object({
  name: z.string().min(1),
  message: z.string().min(1),
  stack: z.string().min(1).optional(),
  timestampMs: z.number().int().nonnegative(),
});

export type CloudflareException = z.infer<typeof cloudflareExceptionSchema>;

export const cloudflareLogEntrySchema = z.object({
  level: z.enum(["debug", "info", "log", "warn", "error"]),
  message: z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).min(1),
  timestampMs: z.number().int().nonnegative(),
});

export type CloudflareLogEntry = z.infer<typeof cloudflareLogEntrySchema>;

export const cloudflareScriptVersionSchema = z.object({
  id: z.string().min(1),
  tag: z.string().min(1).optional(),
  message: z.string().optional(),
});

export type CloudflareScriptVersion = z.infer<typeof cloudflareScriptVersionSchema>;

export const cloudflareHttpEventSchema = z.object({
  request: z
    .object({
      method: z.string().min(1).optional(),
      url: z.string().min(1).optional(),
    })
    .optional(),
  response: z
    .object({
      status: z.number().int().min(100).max(599),
    })
    .optional(),
});

export type CloudflareHttpEvent = z.infer<typeof cloudflareHttpEventSchema>;

export const cloudflareLogpushEventSchema = z.object({
  scriptName: z.string().min(1),
  outcome: cloudflareOutcomeSchema,
  eventTimestampMs: z.number().int().nonnegative(),
  exceptions: z.array(cloudflareExceptionSchema).default([]),
  logs: z.array(cloudflareLogEntrySchema).default([]),
  event: cloudflareHttpEventSchema.optional(),
  scriptVersion: cloudflareScriptVersionSchema.optional(),
  commitSha: commitShaSchema.optional(),
  githubOwner: z.string().min(1).optional(),
  githubRepo: z.string().min(1).optional(),
  rayId: z.string().min(1).optional(),
});

export type CloudflareLogpushEvent = z.infer<typeof cloudflareLogpushEventSchema>;

export const githubRepositorySchema = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1),
  full_name: z.string().min(1),
  owner: z.object({
    login: z.string().min(1),
  }),
  default_branch: z.string().min(1).nullish(),
  html_url: z.string().url().nullish(),
});

export type GitHubRepository = z.infer<typeof githubRepositorySchema>;

export const githubPullRequestRefSchema = z.object({
  sha: commitShaSchema,
  ref: z.string().min(1),
});

export const githubPullRequestWebhookSchema = z.object({
  action: z.string().min(1),
  number: z.number().int().positive(),
  pull_request: z.object({
    number: z.number().int().positive(),
    title: z.string().min(1),
    state: z.enum(["open", "closed"]),
    draft: z.boolean().nullish(),
    body: z.string().nullish(),
    html_url: z.string().url().nullish(),
    updated_at: z.iso.datetime({ offset: true }).nullish(),
    created_at: z.iso.datetime({ offset: true }).nullish(),
    head: githubPullRequestRefSchema,
    base: githubPullRequestRefSchema,
  }),
  repository: githubRepositorySchema,
});

export type GitHubPullRequestWebhook = z.infer<typeof githubPullRequestWebhookSchema>;

export const githubCheckRunConclusionSchema = z.enum([
  "success",
  "failure",
  "neutral",
  "cancelled",
  "skipped",
  "timed_out",
  "action_required",
  "stale",
]);

export const githubCheckRunWebhookSchema = z.object({
  action: z.string().min(1),
  check_run: z.object({
    id: z.number().int().positive(),
    name: z.string().min(1),
    head_sha: commitShaSchema,
    status: z.enum(["queued", "in_progress", "completed"]),
    conclusion: githubCheckRunConclusionSchema.nullable().default(null),
    html_url: z.string().url().nullish(),
    started_at: z.iso.datetime({ offset: true }).nullish(),
    completed_at: z.iso.datetime({ offset: true }).nullish(),
    output: z
      .object({
        title: z.string().nullish(),
        summary: z.string().nullish(),
        text: z.string().nullish(),
      })
      .nullish(),
    pull_requests: z
      .array(
        z.object({
          number: z.number().int().positive(),
        }),
      )
      .default([]),
  }),
  repository: githubRepositorySchema,
});

export type GitHubCheckRunWebhook = z.infer<typeof githubCheckRunWebhookSchema>;

export const githubWorkflowRunConclusionSchema = z.enum([
  "success",
  "failure",
  "neutral",
  "cancelled",
  "skipped",
  "timed_out",
  "action_required",
  "stale",
  "startup_failure",
]);

export const githubWorkflowRunWebhookSchema = z.object({
  action: z.string().min(1),
  workflow_run: z.object({
    id: z.number().int().positive(),
    name: z.string().min(1),
    head_sha: commitShaSchema,
    head_branch: z.string().min(1).nullish(),
    event: z.string().min(1).nullish(),
    status: z.enum(["queued", "in_progress", "completed", "waiting", "requested", "pending"]),
    conclusion: githubWorkflowRunConclusionSchema.nullable().default(null),
    display_title: z.string().min(1).nullish(),
    html_url: z.string().url().nullish(),
    created_at: z.iso.datetime({ offset: true }).nullish(),
    updated_at: z.iso.datetime({ offset: true }).nullish(),
    pull_requests: z
      .array(
        z.object({
          number: z.number().int().positive(),
        }),
      )
      .default([]),
  }),
  repository: githubRepositorySchema,
});

export type GitHubWorkflowRunWebhook = z.infer<typeof githubWorkflowRunWebhookSchema>;

export const normalizedIncidentEventSchema = z.strictObject({
  source: incidentSourceSchema,
  serviceName: z.string().min(1),
  githubOwner: z.string().min(1).nullable(),
  githubRepo: z.string().min(1).nullable(),
  title: z.string().min(1),
  errorMessage: z.string().min(1),
  stackTrace: z.string().min(1).nullable(),
  commitSha: commitShaSchema.nullable(),
  prNumber: z.number().int().positive().nullable(),
  occurredAt: z.iso.datetime({ offset: true }),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/, "Fingerprint must be a 64-char hex SHA-256"),
});

export type NormalizedIncidentEvent = z.infer<typeof normalizedIncidentEventSchema>;
