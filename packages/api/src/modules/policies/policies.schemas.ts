import { z } from "zod";

export const DEFAULT_USER_POLICY = {
  approvalEmail: null,
  emailNotificationsEnabled: true,
  patchableThreshold: 0.5,
  maxFilesPerIncident: 8,
} as const;

export const userPolicyOutputSchema = z.strictObject({
  userId: z.string(),
  approvalEmail: z.string().nullable(),
  emailNotificationsEnabled: z.boolean(),
  patchableThreshold: z.number().min(0.1).max(0.95),
  maxFilesPerIncident: z.number().int().min(1).max(20),
  createdAt: z.date().nullable(),
  updatedAt: z.date().nullable(),
});

export const updateUserPolicyInputSchema = z.strictObject({
  approvalEmail: z.string().trim().max(320).pipe(z.email()).nullable().optional(),
  emailNotificationsEnabled: z.boolean().optional(),
  patchableThreshold: z.number().min(0.1).max(0.95).optional(),
  maxFilesPerIncident: z.number().int().min(1).max(20).optional(),
});

export type UserPolicyOutput = z.infer<typeof userPolicyOutputSchema>;
export type UpdateUserPolicyInput = z.infer<typeof updateUserPolicyInputSchema>;
