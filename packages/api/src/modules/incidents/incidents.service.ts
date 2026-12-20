import type { Database } from "@Juryrigg/db";
import {
  incidentDiagnoses,
  type DiagnosisConfidence,
  type IncidentDiagnosis,
} from "@Juryrigg/db/schema/incident-diagnoses";
import { incidents, type Incident, type IncidentStatus } from "@Juryrigg/db/schema/incidents";
import { serviceMappings, type ServiceMapping } from "@Juryrigg/db/schema/service-mappings";
import { ORPCError } from "@orpc/server";
import { and, desc, eq } from "drizzle-orm";

import {
  recordIncidentPatchResultInputSchema,
  type DismissIncidentInput,
  type GetIncidentByIdInput,
  type GetIncidentWithDiagnosesInput,
  type IncidentDiagnosisOutput,
  type IncidentWithDiagnosesOutput,
  type ListIncidentsInput,
  type RecordIncidentPatchResultInput,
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

function parseAffectedFiles(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === "string");
    }
    return [];
  } catch {
    return [];
  }
}

function toIncidentDiagnosisOutput(row: IncidentDiagnosis): IncidentDiagnosisOutput {
  return {
    id: row.id,
    incidentId: row.incidentId,
    isCodeBug: row.isCodeBug,
    confidence: row.confidence,
    reasoning: row.reasoning,
    summary: row.summary,
    unifiedDiff: row.unifiedDiff,
    affectedFiles: parseAffectedFiles(row.affectedFilesJson),
    filesReadCount: row.filesReadCount,
    model: row.model,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function getIncidentWithDiagnoses(
  db: Database,
  userId: string,
  input: GetIncidentWithDiagnosesInput,
): Promise<IncidentWithDiagnosesOutput> {
  const incident = await getIncidentById(db, userId, input);
  const diagnosisRows = await listIncidentDiagnoses(db, incident.id);

  return {
    incident,
    diagnoses: diagnosisRows.map(toIncidentDiagnosisOutput),
  };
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

export interface StartedIncidentDiagnosis {
  incident: Incident;
  serviceMapping: ServiceMapping | null;
}

export async function startIncidentDiagnosis(
  db: Database,
  incidentId: string,
  workflowInstanceId: string,
  now: Date = new Date(),
): Promise<StartedIncidentDiagnosis | null> {
  const [existing] = await db.select().from(incidents).where(eq(incidents.id, incidentId)).limit(1);

  if (!existing) {
    return null;
  }

  const [updated] = await db
    .update(incidents)
    .set({
      status: "diagnosing",
      workflowInstanceId,
      updatedAt: now,
    })
    .where(eq(incidents.id, incidentId))
    .returning();

  let serviceMapping: ServiceMapping | null = null;
  if (existing.serviceMappingId) {
    const [mapping] = await db
      .select()
      .from(serviceMappings)
      .where(eq(serviceMappings.id, existing.serviceMappingId))
      .limit(1);
    serviceMapping = mapping ?? null;
  }

  return {
    incident: updated ?? {
      ...existing,
      status: "diagnosing",
      workflowInstanceId,
      updatedAt: now,
    },
    serviceMapping,
  };
}

export interface PersistIncidentDiagnosisInput {
  id?: string;
  incidentId: string;
  isCodeBug: boolean;
  confidence: DiagnosisConfidence;
  reasoning: string;
  summary: string | null;
  unifiedDiff: string | null;
  affectedFiles: readonly string[];
  filesReadCount: number;
  model: string;
  now?: Date;
}

export async function persistIncidentDiagnosis(
  db: Database,
  input: PersistIncidentDiagnosisInput,
): Promise<IncidentDiagnosis> {
  const timestamp = input.now ?? new Date();
  const id = input.id ?? crypto.randomUUID();

  const [created] = await db
    .insert(incidentDiagnoses)
    .values({
      id,
      incidentId: input.incidentId,
      isCodeBug: input.isCodeBug,
      confidence: input.confidence,
      reasoning: input.reasoning,
      summary: input.summary,
      unifiedDiff: input.unifiedDiff,
      affectedFilesJson: JSON.stringify(input.affectedFiles),
      filesReadCount: input.filesReadCount,
      model: input.model,
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .returning();

  if (!created) {
    throw new Error("Failed to persist incident diagnosis");
  }

  return created;
}

export async function listIncidentDiagnoses(
  db: Database,
  incidentId: string,
): Promise<IncidentDiagnosis[]> {
  return db
    .select()
    .from(incidentDiagnoses)
    .where(eq(incidentDiagnoses.incidentId, incidentId))
    .orderBy(desc(incidentDiagnoses.createdAt));
}

export async function updateIncidentStatus(
  db: Database,
  incidentId: string,
  status: IncidentStatus,
  now: Date = new Date(),
): Promise<Incident | null> {
  const [updated] = await db
    .update(incidents)
    .set({
      status,
      updatedAt: now,
    })
    .where(eq(incidents.id, incidentId))
    .returning();

  return updated ?? null;
}

export async function recordIncidentPatchResult(
  db: Database,
  incidentId: string,
  input: RecordIncidentPatchResultInput,
  now: Date = new Date(),
): Promise<Incident | null> {
  const parsed = recordIncidentPatchResultInputSchema.parse(input);

  const [updated] = await db
    .update(incidents)
    .set({
      patchBranch: parsed.patchBranch,
      patchCommitSha: parsed.patchCommitSha,
      patchPrUrl: parsed.patchPrUrl,
      status: "patched",
      updatedAt: now,
    })
    .where(eq(incidents.id, incidentId))
    .returning();

  return updated ?? null;
}
