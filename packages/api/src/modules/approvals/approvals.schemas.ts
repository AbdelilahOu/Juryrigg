import { z } from "zod";

export const approvalActionSchema = z.enum(["approve", "reject"]);

export type ApprovalAction = z.infer<typeof approvalActionSchema>;

export const approvalSeveritySchema = z.enum(["Low", "Medium", "High", "Critical"]);

export type ApprovalSeverity = z.infer<typeof approvalSeveritySchema>;

const emailAddressSchema = z
  .string()
  .trim()
  .min(3)
  .max(320)
  .refine((value) => !/[\r\n]/.test(value), "Email address must not contain line breaks")
  .refine(
    (value) =>
      /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value) ||
      /^[^<>]+<[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>$/.test(value),
    "Must be a valid email address or 'Name <email>' format",
  );

const httpUrlSchema = z
  .url()
  .refine(
    (url) => url.startsWith("https://") || url.startsWith("http://"),
    "URL must use http or https protocol",
  );

export const approvalTokenPayloadSchema = z.strictObject({
  incidentId: z.string().trim().min(1),
  diagnosisId: z.string().trim().min(1),
  workflowInstanceId: z.string().trim().min(1),
  action: approvalActionSchema,
  nonce: z.string().trim().min(1).max(256),
  exp: z.number().int().positive(),
});

export type ApprovalTokenPayload = z.infer<typeof approvalTokenPayloadSchema>;

export const approvalEmailContextSchema = z.strictObject({
  incidentId: z.string().trim().min(1),
  incidentTitle: z.string().trim().min(1),
  incidentSummary: z.string().trim().min(1),
  serviceName: z.string().trim().min(1),
  repoName: z.string().trim().min(1),
  ref: z.string().trim().min(1).optional(),
  prNumber: z.number().int().positive().optional(),
  commitSha: z.string().trim().min(7).max(40).optional(),
  severity: approvalSeveritySchema.optional(),
  confidence: z.number().min(0).max(1).optional(),
  diagnosisSummary: z.string().trim().min(1),
  unifiedDiff: z.string().min(1),
  approveUrl: httpUrlSchema,
  rejectUrl: httpUrlSchema,
  expiresAt: z.iso.datetime({ offset: true }),
});

export type ApprovalEmailContext = z.infer<typeof approvalEmailContextSchema>;

export const approvalEmailOptionsSchema = z.strictObject({
  from: emailAddressSchema,
  to: emailAddressSchema,
  maxDiffChars: z.number().int().positive().max(200_000).optional(),
  maxDiffLines: z.number().int().positive().max(5_000).optional(),
});

export type ApprovalEmailOptions = z.infer<typeof approvalEmailOptionsSchema>;

export const approvalEmailMessageSchema = z.strictObject({
  from: emailAddressSchema,
  to: emailAddressSchema,
  subject: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .refine((value) => !/[\r\n]/.test(value), "Subject must not contain line breaks"),
  text: z.string().min(1),
  html: z.string().min(1),
});

export type ApprovalEmailMessage = z.infer<typeof approvalEmailMessageSchema>;
