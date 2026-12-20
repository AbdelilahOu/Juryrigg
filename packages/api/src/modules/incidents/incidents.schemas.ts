import { diagnosisConfidences } from "@Juryrigg/db/schema/incident-diagnoses";
import { incidentSources, incidentStatuses } from "@Juryrigg/db/schema/incidents";
import { z } from "zod";

export const incidentIdSchema = z.strictObject({
  id: z.string().trim().min(1),
});

export const listIncidentsInputSchema = z
  .strictObject({
    status: z.enum(incidentStatuses).optional(),
    source: z.enum(incidentSources).optional(),
    serviceMappingId: z.string().trim().min(1).optional(),
    limit: z.number().int().min(1).max(100).optional(),
  })
  .optional();

export const getIncidentByIdInputSchema = incidentIdSchema;

export const getIncidentWithDiagnosesInputSchema = incidentIdSchema;

export const dismissIncidentInputSchema = incidentIdSchema;

export const recordIncidentPatchResultInputSchema = z.strictObject({
  patchBranch: z.string().trim().min(1),
  patchCommitSha: z.string().trim().min(7).max(64),
  patchPrUrl: z.string().trim().min(1),
});

export const incidentOutputSchema = z.strictObject({
  id: z.string(),
  userId: z.string(),
  serviceMappingId: z.string().nullable(),
  source: z.enum(incidentSources),
  fingerprint: z.string(),
  status: z.enum(incidentStatuses),
  title: z.string(),
  errorMessage: z.string(),
  stackTrace: z.string().nullable(),
  serviceName: z.string().nullable(),
  githubOwner: z.string().nullable(),
  githubRepo: z.string().nullable(),
  commitSha: z.string().nullable(),
  prNumber: z.number().int().nullable(),
  workflowInstanceId: z.string().nullable(),
  patchBranch: z.string().nullable(),
  patchCommitSha: z.string().nullable(),
  patchPrUrl: z.string().nullable(),
  occurrenceCount: z.number().int(),
  firstSeenAt: z.date(),
  lastSeenAt: z.date(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const incidentDiagnosisOutputSchema = z.strictObject({
  id: z.string(),
  incidentId: z.string(),
  isCodeBug: z.boolean(),
  confidence: z.enum(diagnosisConfidences),
  reasoning: z.string(),
  summary: z.string().nullable(),
  unifiedDiff: z.string().nullable(),
  affectedFiles: z.array(z.string()),
  filesReadCount: z.number().int(),
  model: z.string(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const incidentWithDiagnosesOutputSchema = z.strictObject({
  incident: incidentOutputSchema,
  diagnoses: incidentDiagnosisOutputSchema.array(),
});

export type ListIncidentsInput = z.infer<typeof listIncidentsInputSchema>;
export type GetIncidentByIdInput = z.infer<typeof getIncidentByIdInputSchema>;
export type GetIncidentWithDiagnosesInput = z.infer<typeof getIncidentWithDiagnosesInputSchema>;
export type DismissIncidentInput = z.infer<typeof dismissIncidentInputSchema>;
export type RecordIncidentPatchResultInput = z.infer<typeof recordIncidentPatchResultInputSchema>;
export type IncidentDiagnosisOutput = z.infer<typeof incidentDiagnosisOutputSchema>;
export type IncidentWithDiagnosesOutput = z.infer<typeof incidentWithDiagnosesOutputSchema>;
