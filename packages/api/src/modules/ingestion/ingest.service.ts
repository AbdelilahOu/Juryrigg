import type { Database } from "@Juryrigg/db";
import {
  incidents,
  type Incident,
  type IncidentSource as DbIncidentSource,
  type IncidentStatus,
} from "@Juryrigg/db/schema/incidents";
import { serviceMappings, type ServiceMapping } from "@Juryrigg/db/schema/service-mappings";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";

import {
  deduplicateIncident,
  type ActiveIncidentRecord,
  type DeduplicationReason,
  type DedupKvStore,
  type DedupOptions,
  type IncidentDedupRepository,
} from "./dedup.service";
import type {
  IncidentSource as IngestionIncidentSource,
  NormalizedIncidentEvent,
} from "./ingestion.schemas";
import {
  normalizeCloudflareLogpushEvent,
  normalizeGitHubWebhookEvent,
  type NormalizeOptions,
} from "./normalize";

export const ACTIVE_INCIDENT_STATUSES: readonly IncidentStatus[] = [
  "open",
  "diagnosing",
  "awaiting_approval",
  "approved",
];

export type IngestReason = DeduplicationReason | "non_actionable" | "unmapped_service";

export interface IngestDependencies {
  db: Database;
  kv: DedupKvStore;
}

export interface IngestWebhookResult {
  accepted: boolean;
  deduplicated: boolean;
  incidentId: string | null;
  reason: IngestReason;
  serviceName?: string;
  serviceMappingId?: string;
  fingerprint?: string;
  occurrenceCount?: number;
}

export function toDbIncidentSource(source: IngestionIncidentSource): DbIncidentSource {
  return source === "cloudflare_logpush" ? "cloudflare_logpush" : "github_webhook";
}

function toActiveIncidentRecord(row: Incident): ActiveIncidentRecord {
  return {
    id: row.id,
    fingerprint: row.fingerprint,
    status: row.status,
    occurrenceCount: row.occurrenceCount,
    lastSeenAt: row.lastSeenAt.toISOString(),
  };
}

/**
 * Resolves the enabled `service_mappings` record for a normalized incident event.
 * Checks `serviceName` first, then falls back to `(githubOwner, githubRepo)` matching.
 */
export async function resolveServiceMappingForEvent(
  db: Database,
  event: NormalizedIncidentEvent,
): Promise<ServiceMapping | null> {
  const [byServiceName] = await db
    .select()
    .from(serviceMappings)
    .where(
      and(eq(serviceMappings.enabled, true), eq(serviceMappings.serviceName, event.serviceName)),
    )
    .orderBy(asc(serviceMappings.createdAt))
    .limit(1);

  if (byServiceName) {
    return byServiceName;
  }

  if (event.githubOwner && event.githubRepo) {
    const [byRepo] = await db
      .select()
      .from(serviceMappings)
      .where(
        and(
          eq(serviceMappings.enabled, true),
          eq(serviceMappings.githubOwner, event.githubOwner),
          eq(serviceMappings.githubRepo, event.githubRepo),
        ),
      )
      .orderBy(asc(serviceMappings.createdAt))
      .limit(1);

    if (byRepo) {
      return byRepo;
    }
  }

  return null;
}

/**
 * D1-backed implementation of `IncidentDedupRepository` scoped to the resolved
 * `ServiceMapping`'s owner.
 */
export function createD1IncidentDedupRepository(
  db: Database,
  mapping: ServiceMapping,
): IncidentDedupRepository {
  return {
    async findActiveByFingerprint(fingerprint: string): Promise<ActiveIncidentRecord | null> {
      const [row] = await db
        .select()
        .from(incidents)
        .where(
          and(
            eq(incidents.userId, mapping.userId),
            eq(incidents.fingerprint, fingerprint),
            inArray(incidents.status, [...ACTIVE_INCIDENT_STATUSES]),
          ),
        )
        .orderBy(desc(incidents.lastSeenAt))
        .limit(1);

      return row ? toActiveIncidentRecord(row) : null;
    },

    async recordOccurrence(
      incidentId: string,
      occurredAt: string,
    ): Promise<ActiveIncidentRecord | null> {
      const now = new Date();
      const [updated] = await db
        .update(incidents)
        .set({
          occurrenceCount: sql`${incidents.occurrenceCount} + 1`,
          lastSeenAt: new Date(occurredAt),
          updatedAt: now,
        })
        .where(
          and(
            eq(incidents.id, incidentId),
            eq(incidents.userId, mapping.userId),
            inArray(incidents.status, [...ACTIVE_INCIDENT_STATUSES]),
          ),
        )
        .returning();

      return updated ? toActiveIncidentRecord(updated) : null;
    },

    async createIncident(event: NormalizedIncidentEvent): Promise<ActiveIncidentRecord> {
      const now = new Date();
      const occurredAtDate = new Date(event.occurredAt);
      const [created] = await db
        .insert(incidents)
        .values({
          id: crypto.randomUUID(),
          userId: mapping.userId,
          serviceMappingId: mapping.id,
          source: toDbIncidentSource(event.source),
          fingerprint: event.fingerprint,
          status: "open",
          title: event.title,
          errorMessage: event.errorMessage,
          stackTrace: event.stackTrace,
          serviceName: event.serviceName,
          githubOwner: event.githubOwner ?? mapping.githubOwner,
          githubRepo: event.githubRepo ?? mapping.githubRepo,
          commitSha: event.commitSha,
          prNumber: event.prNumber,
          occurrenceCount: 1,
          firstSeenAt: occurredAtDate,
          lastSeenAt: occurredAtDate,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      if (!created) {
        throw new Error("Failed to persist incident in D1");
      }

      return toActiveIncidentRecord(created);
    },
  };
}

export async function ingestNormalizedEvent(
  event: NormalizedIncidentEvent,
  deps: IngestDependencies,
  options?: DedupOptions,
): Promise<IngestWebhookResult> {
  const mapping = await resolveServiceMappingForEvent(deps.db, event);
  if (!mapping) {
    return {
      accepted: false,
      deduplicated: false,
      incidentId: null,
      reason: "unmapped_service",
      serviceName: event.serviceName,
      fingerprint: event.fingerprint,
    };
  }

  const repository = createD1IncidentDedupRepository(deps.db, mapping);
  const dedup = await deduplicateIncident(event, { kv: deps.kv, repository }, options);

  return {
    accepted: true,
    deduplicated: !dedup.shouldTriggerWorkflow,
    incidentId: dedup.incident.id,
    reason: dedup.reason,
    serviceName: event.serviceName,
    serviceMappingId: mapping.id,
    fingerprint: event.fingerprint,
    occurrenceCount: dedup.incident.occurrenceCount,
  };
}

export async function ingestCloudflareWebhook(
  rawPayload: unknown,
  deps: IngestDependencies,
  options?: DedupOptions,
): Promise<IngestWebhookResult> {
  const normalized = await normalizeCloudflareLogpushEvent(rawPayload);
  if (!normalized) {
    return {
      accepted: false,
      deduplicated: false,
      incidentId: null,
      reason: "non_actionable",
    };
  }

  return ingestNormalizedEvent(normalized, deps, options);
}

export async function ingestGitHubWebhook(
  eventName: string,
  rawPayload: unknown,
  deps: IngestDependencies,
  options?: DedupOptions & NormalizeOptions,
): Promise<IngestWebhookResult> {
  const normalized = await normalizeGitHubWebhookEvent(eventName, rawPayload, options);
  if (!normalized) {
    return {
      accepted: false,
      deduplicated: false,
      incidentId: null,
      reason: "non_actionable",
    };
  }

  return ingestNormalizedEvent(normalized, deps, options);
}
