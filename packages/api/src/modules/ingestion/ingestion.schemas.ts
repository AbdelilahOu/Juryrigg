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

export const cloudflareExceptionSchema = z.strictObject({
  name: z.string().min(1),
  message: z.string().min(1),
  stack: z.string().min(1).optional(),
  timestampMs: z.number().int().nonnegative(),
});

export type CloudflareException = z.infer<typeof cloudflareExceptionSchema>;

export const cloudflareLogEntrySchema = z.strictObject({
  level: z.enum(["debug", "info", "log", "warn", "error"]),
  message: z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).min(1),
  timestampMs: z.number().int().nonnegative(),
});

export type CloudflareLogEntry = z.infer<typeof cloudflareLogEntrySchema>;

export const cloudflareScriptVersionSchema = z.strictObject({
  id: z.string().min(1),
  tag: z.string().min(1).optional(),
  message: z.string().optional(),
});

export type CloudflareScriptVersion = z.infer<typeof cloudflareScriptVersionSchema>;

export const cloudflareHttpEventSchema = z.strictObject({
  request: z
    .strictObject({
      method: z.string().min(1).optional(),
      url: z.string().min(1).optional(),
    })
    .optional(),
  response: z
    .strictObject({
      status: z.number().int().min(100).max(599),
    })
    .optional(),
});

export type CloudflareHttpEvent = z.infer<typeof cloudflareHttpEventSchema>;

export const cloudflareLogpushEventSchema = z.strictObject({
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

export const githubRepositorySchema = z.strictObject({
  id: z.number().int().positive(),
  name: z.string().min(1),
  full_name: z.string().min(1),
  owner: z.strictObject({
    login: z.string().min(1),
  }),
  default_branch: z.string().min(1).optional(),
  html_url: z.string().url().optional(),
});

export type GitHubRepository = z.infer<typeof githubRepositorySchema>;

export const githubPullRequestRefSchema = z.strictObject({
  sha: commitShaSchema,
  ref: z.string().min(1),
});

export const githubPullRequestWebhookSchema = z.strictObject({
  action: z.string().min(1),
  number: z.number().int().positive(),
  pull_request: z.strictObject({
    number: z.number().int().positive(),
    title: z.string().min(1),
    state: z.enum(["open", "closed"]),
    draft: z.boolean().optional(),
    body: z.string().nullable().optional(),
    html_url: z.string().url().optional(),
    updated_at: z.iso.datetime({ offset: true }).optional(),
    created_at: z.iso.datetime({ offset: true }).optional(),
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

export const githubCheckRunWebhookSchema = z.strictObject({
  action: z.string().min(1),
  check_run: z.strictObject({
    id: z.number().int().positive(),
    name: z.string().min(1),
    head_sha: commitShaSchema,
    status: z.enum(["queued", "in_progress", "completed"]),
    conclusion: githubCheckRunConclusionSchema.nullable(),
    html_url: z.string().url().optional(),
    started_at: z.iso.datetime({ offset: true }).nullable().optional(),
    completed_at: z.iso.datetime({ offset: true }).nullable().optional(),
    output: z
      .strictObject({
        title: z.string().nullable(),
        summary: z.string().nullable(),
        text: z.string().nullable().optional(),
      })
      .optional(),
    pull_requests: z
      .array(
        z.strictObject({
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

export const githubWorkflowRunWebhookSchema = z.strictObject({
  action: z.string().min(1),
  workflow_run: z.strictObject({
    id: z.number().int().positive(),
    name: z.string().min(1),
    head_sha: commitShaSchema,
    head_branch: z.string().min(1).optional(),
    event: z.string().min(1).optional(),
    status: z.enum(["queued", "in_progress", "completed", "waiting", "requested", "pending"]),
    conclusion: githubWorkflowRunConclusionSchema.nullable(),
    display_title: z.string().min(1).optional(),
    html_url: z.string().url().optional(),
    created_at: z.iso.datetime({ offset: true }).optional(),
    updated_at: z.iso.datetime({ offset: true }).optional(),
    pull_requests: z
      .array(
        z.strictObject({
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
