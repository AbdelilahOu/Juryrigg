import type { Database } from "@Juryrigg/db";
import { incidents, type Incident } from "@Juryrigg/db/schema/incidents";
import { ORPCError } from "@orpc/server";
import { and, desc, eq } from "drizzle-orm";

import type {
  DismissIncidentInput,
  GetIncidentByIdInput,
  ListIncidentsInput,
} from "./incidents.schemas";

const DEFAULT_LIST_LIMIT = 50;

export async function listIncidents(
  db: Database,
  userId: string,
  input?: ListIncidentsInput,
): Promise<Incident[]> {
  const conditions = [eq(incidents.userId, userId)];

  if (input?.status !== undefined) {
    conditions.push(eq(incidents.status, input.status));
  }
  if (input?.source !== undefined) {
    conditions.push(eq(incidents.source, input.source));
  }
  if (input?.serviceMappingId !== undefined) {
    conditions.push(eq(incidents.serviceMappingId, input.serviceMappingId));
  }

  return db
    .select()
    .from(incidents)
    .where(and(...conditions))
    .orderBy(desc(incidents.lastSeenAt))
    .limit(input?.limit ?? DEFAULT_LIST_LIMIT);
}

export async function getIncidentById(
  db: Database,
  userId: string,
  input: GetIncidentByIdInput,
): Promise<Incident> {
  const [incident] = await db
    .select()
    .from(incidents)
    .where(and(eq(incidents.id, input.id), eq(incidents.userId, userId)))
    .limit(1);

  if (!incident) {
    throw new ORPCError("NOT_FOUND", {
      message: "Incident not found",
    });
  }

  return incident;
}

export async function dismissIncident(
  db: Database,
  userId: string,
  input: DismissIncidentInput,
): Promise<Incident> {
  const [updated] = await db
    .update(incidents)
    .set({
      status: "dismissed",
      updatedAt: new Date(),
    })
    .where(and(eq(incidents.id, input.id), eq(incidents.userId, userId)))
    .returning();

  if (!updated) {
    throw new ORPCError("NOT_FOUND", {
      message: "Incident not found",
    });
  }

  return updated;
}
