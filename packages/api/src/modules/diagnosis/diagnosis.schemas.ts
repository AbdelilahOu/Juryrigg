import { z } from "zod";

import { incidentSourceSchema } from "../ingestion/ingestion.schemas";

export const diagnosisFileSnippetSchema = z.strictObject({
  path: z.string().trim().min(1),
  content: z.string(),
  startLine: z.number().int().positive().optional(),
  endLine: z.number().int().positive().optional(),
});

export type DiagnosisFileSnippet = z.infer<typeof diagnosisFileSnippetSchema>;

export const diagnosisContextSchema = z.strictObject({
  title: z.string().trim().min(1),
  errorMessage: z.string().trim().min(1),
  stackTrace: z.string().nullable().optional(),
  source: incidentSourceSchema,
  serviceName: z.string().trim().min(1),
  fileSnippets: z.array(diagnosisFileSnippetSchema).default([]),
});

export type DiagnosisContext = z.input<typeof diagnosisContextSchema>;
export type ParsedDiagnosisContext = z.output<typeof diagnosisContextSchema>;

export const diagnosisConfidenceSchema = z.enum(["low", "medium", "high"]);

export type DiagnosisConfidence = z.infer<typeof diagnosisConfidenceSchema>;

export const pass1VerificationResultSchema = z.strictObject({
  isCodeBug: z.boolean(),
  confidence: diagnosisConfidenceSchema,
  reasoning: z.string().trim().min(1),
  suspectedFiles: z.array(z.string().trim().min(1)),
});

export type Pass1VerificationResult = z.infer<typeof pass1VerificationResultSchema>;

export const pass2PatchResultSchema = z.strictObject({
  summary: z.string().trim().min(1),
  unifiedDiff: z.string().trim().min(1),
  affectedFiles: z.array(z.string().trim().min(1)).min(1),
});

export type Pass2PatchResult = z.infer<typeof pass2PatchResultSchema>;

export const twoPassDiagnosisResultSchema = z.strictObject({
  model: z.string().trim().min(1),
  pass1: pass1VerificationResultSchema,
  pass2: pass2PatchResultSchema.optional(),
  skippedPatchReason: z.string().trim().min(1).optional(),
});

export type TwoPassDiagnosisResult = z.infer<typeof twoPassDiagnosisResultSchema>;
