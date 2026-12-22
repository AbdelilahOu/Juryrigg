import { z } from "zod";

const nonEmptyTrimmed = (max: number) => z.string().trim().min(1).max(max);

export const serviceMappingIdSchema = z.strictObject({
  id: z.string().trim().min(1),
});

export const listServiceMappingsInputSchema = z
  .strictObject({
    enabled: z.boolean().optional(),
  })
  .optional();

export const createServiceMappingInputSchema = z.strictObject({
  serviceName: nonEmptyTrimmed(200),
  githubOwner: nonEmptyTrimmed(100),
  githubRepo: nonEmptyTrimmed(100),
  defaultBranch: nonEmptyTrimmed(100).optional(),
  enabled: z.boolean().optional(),
});

export const updateServiceMappingInputSchema = z.strictObject({
  id: z.string().trim().min(1),
  serviceName: nonEmptyTrimmed(200).optional(),
  githubOwner: nonEmptyTrimmed(100).optional(),
  githubRepo: nonEmptyTrimmed(100).optional(),
  defaultBranch: nonEmptyTrimmed(100).optional(),
  enabled: z.boolean().optional(),
});

export const deleteServiceMappingInputSchema = serviceMappingIdSchema;

export const serviceMappingOutputSchema = z.strictObject({
  id: z.string(),
  userId: z.string(),
  serviceName: z.string(),
  githubOwner: z.string(),
  githubRepo: z.string(),
  defaultBranch: z.string(),
  enabled: z.boolean(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const deleteServiceMappingOutputSchema = z.strictObject({
  id: z.string(),
  deleted: z.literal(true),
});

export const githubRepositorySchema = z.strictObject({
  id: z.number().int(),
  name: z.string().min(1),
  fullName: z.string().min(1),
  owner: z.string().min(1),
  defaultBranch: z.string().min(1),
  private: z.boolean(),
  description: z.string().nullable(),
  htmlUrl: z.string().url(),
  language: z.string().nullable(),
  pushedAt: z.string().nullable(),
});

export const listGitHubReposInputSchema = z
  .strictObject({
    query: z.string().trim().max(100).optional(),
  })
  .optional();

export const listGitHubReposOutputSchema = z.strictObject({
  configured: z.boolean(),
  repositories: githubRepositorySchema.array(),
});

export type ListServiceMappingsInput = z.infer<typeof listServiceMappingsInputSchema>;
export type CreateServiceMappingInput = z.infer<typeof createServiceMappingInputSchema>;
export type UpdateServiceMappingInput = z.infer<typeof updateServiceMappingInputSchema>;
export type DeleteServiceMappingInput = z.infer<typeof deleteServiceMappingInputSchema>;
export type GitHubRepositoryOutput = z.infer<typeof githubRepositorySchema>;
export type ListGitHubReposInput = z.infer<typeof listGitHubReposInputSchema>;
export type ListGitHubReposOutput = z.infer<typeof listGitHubReposOutputSchema>;
