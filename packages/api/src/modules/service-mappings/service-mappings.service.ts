import type { Database } from "@Juryrigg/db";
import { serviceMappings, type ServiceMapping } from "@Juryrigg/db/schema/service-mappings";
import { ORPCError } from "@orpc/server";
import { and, desc, eq, ne } from "drizzle-orm";

import type { GitHubRepositoriesPort, GitHubRepositorySummary } from "./service-mappings.ports";
import type {
  CreateServiceMappingInput,
  DeleteServiceMappingInput,
  ListGitHubReposInput,
  ListGitHubReposOutput,
  ListServiceMappingsInput,
  UpdateServiceMappingInput,
} from "./service-mappings.schemas";

export async function listGitHubRepositories(
  githubRepos: GitHubRepositoriesPort | undefined,
  input?: ListGitHubReposInput,
): Promise<ListGitHubReposOutput> {
  if (!githubRepos || !githubRepos.isConfigured()) {
    return {
      configured: false,
      repositories: [],
    };
  }

  let repositories: GitHubRepositorySummary[];
  try {
    repositories = await githubRepos.listAccessibleRepositories({
      query: input?.query,
    });
  } catch (error) {
    throw new ORPCError("BAD_GATEWAY", {
      message:
        error instanceof Error && error.message
          ? error.message
          : "Failed to load repositories from GitHub.",
    });
  }

  return {
    configured: true,
    repositories,
  };
}

export async function listServiceMappings(
  db: Database,
  userId: string,
  input?: ListServiceMappingsInput,
): Promise<ServiceMapping[]> {
  const conditions = [eq(serviceMappings.userId, userId)];

  if (input?.enabled !== undefined) {
    conditions.push(eq(serviceMappings.enabled, input.enabled));
  }

  return db
    .select()
    .from(serviceMappings)
    .where(and(...conditions))
    .orderBy(desc(serviceMappings.createdAt));
}

export async function createServiceMapping(
  db: Database,
  userId: string,
  input: CreateServiceMappingInput,
): Promise<ServiceMapping> {
  const [existing] = await db
    .select({ id: serviceMappings.id })
    .from(serviceMappings)
    .where(
      and(eq(serviceMappings.userId, userId), eq(serviceMappings.serviceName, input.serviceName)),
    )
    .limit(1);

  if (existing) {
    throw new ORPCError("CONFLICT", {
      message: `A service mapping for "${input.serviceName}" already exists`,
    });
  }

  const now = new Date();
  const [created] = await db
    .insert(serviceMappings)
    .values({
      id: crypto.randomUUID(),
      userId,
      serviceName: input.serviceName,
      githubOwner: input.githubOwner,
      githubRepo: input.githubRepo,
      defaultBranch: input.defaultBranch ?? "main",
      enabled: input.enabled ?? true,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  if (!created) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "Failed to create service mapping",
    });
  }

  return created;
}

export async function updateServiceMapping(
  db: Database,
  userId: string,
  input: UpdateServiceMappingInput,
): Promise<ServiceMapping> {
  const [existing] = await db
    .select()
    .from(serviceMappings)
    .where(and(eq(serviceMappings.id, input.id), eq(serviceMappings.userId, userId)))
    .limit(1);

  if (!existing) {
    throw new ORPCError("NOT_FOUND", {
      message: "Service mapping not found",
    });
  }

  if (input.serviceName !== undefined && input.serviceName !== existing.serviceName) {
    const [conflict] = await db
      .select({ id: serviceMappings.id })
      .from(serviceMappings)
      .where(
        and(
          eq(serviceMappings.userId, userId),
          eq(serviceMappings.serviceName, input.serviceName),
          ne(serviceMappings.id, input.id),
        ),
      )
      .limit(1);

    if (conflict) {
      throw new ORPCError("CONFLICT", {
        message: `A service mapping for "${input.serviceName}" already exists`,
      });
    }
  }

  const [updated] = await db
    .update(serviceMappings)
    .set({
      serviceName: input.serviceName ?? existing.serviceName,
      githubOwner: input.githubOwner ?? existing.githubOwner,
      githubRepo: input.githubRepo ?? existing.githubRepo,
      defaultBranch: input.defaultBranch ?? existing.defaultBranch,
      enabled: input.enabled ?? existing.enabled,
      updatedAt: new Date(),
    })
    .where(and(eq(serviceMappings.id, input.id), eq(serviceMappings.userId, userId)))
    .returning();

  if (!updated) {
    throw new ORPCError("NOT_FOUND", {
      message: "Service mapping not found",
    });
  }

  return updated;
}

export async function deleteServiceMapping(
  db: Database,
  userId: string,
  input: DeleteServiceMappingInput,
): Promise<{ id: string; deleted: true }> {
  const [deleted] = await db
    .delete(serviceMappings)
    .where(and(eq(serviceMappings.id, input.id), eq(serviceMappings.userId, userId)))
    .returning({ id: serviceMappings.id });

  if (!deleted) {
    throw new ORPCError("NOT_FOUND", {
      message: "Service mapping not found",
    });
  }

  return { id: deleted.id, deleted: true };
}
