import { z } from "zod";

export const quotaStatuses = ["ok", "warning", "exceeded"] as const;

export const quotaStatusSchema = z.enum(quotaStatuses);
export type QuotaStatus = z.infer<typeof quotaStatusSchema>;

export const quotaMetricSummarySchema = z.strictObject({
  used: z.number().nonnegative(),
  limit: z.number().positive(),
  remaining: z.number().nonnegative(),
  percentUsed: z.number().nonnegative(),
  status: quotaStatusSchema,
});
export type QuotaMetricSummary = z.infer<typeof quotaMetricSummarySchema>;

export const artifactsOpsBreakdownSchema = z.strictObject({
  filesReadCount: z.number().int().nonnegative(),
  readOps: z.number().nonnegative(),
  patchedCount: z.number().int().nonnegative(),
  writeTokenOps: z.number().nonnegative(),
  forkOps: z.number().nonnegative(),
});
export type ArtifactsOpsBreakdown = z.infer<typeof artifactsOpsBreakdownSchema>;

export const aiWindowCountsSchema = z.strictObject({
  generative: z.number().int().nonnegative(),
  clefTriage: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
export type AiWindowCounts = z.infer<typeof aiWindowCountsSchema>;

export const aiDiagnosesCountSchema = z.strictObject({
  daily: aiWindowCountsSchema,
  rolling30d: aiWindowCountsSchema,
});
export type AiDiagnosesCount = z.infer<typeof aiDiagnosesCountSchema>;

export const incidentsCountSchema = z.strictObject({
  active: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  last24h: z.number().int().nonnegative(),
  last30d: z.number().int().nonnegative(),
});
export type IncidentsCount = z.infer<typeof incidentsCountSchema>;

export const quotaWindowSchema = z.strictObject({
  daily: z.literal("24h"),
  rolling: z.literal("30d"),
  asOf: z.date(),
  dailyStart: z.date(),
  rolling30dStart: z.date(),
});
export type QuotaWindow = z.infer<typeof quotaWindowSchema>;

export const quotaSummaryOutputSchema = z.strictObject({
  window: quotaWindowSchema,
  artifactsWeightedOps: quotaMetricSummarySchema,
  artifactsBreakdown: artifactsOpsBreakdownSchema,
  aiDiagnosesCount: aiDiagnosesCountSchema,
  incidentsCount: incidentsCountSchema,
  overallStatus: quotaStatusSchema,
});
export type QuotaSummaryOutput = z.infer<typeof quotaSummaryOutputSchema>;
