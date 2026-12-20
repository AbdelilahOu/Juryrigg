import { normalizedIncidentEventSchema, type NormalizedIncidentEvent } from "./ingestion.schemas";

export const DEFAULT_DEDUP_TTL_SECONDS = 300;
export const DEDUP_KV_PREFIX = "dedup:";

export interface DedupKvStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface ActiveIncidentRecord {
  id: string;
  fingerprint: string;
  status: string;
  occurrenceCount: number;
  lastSeenAt: string;
}

export interface IncidentDedupRepository {
  findActiveByFingerprint(fingerprint: string): Promise<ActiveIncidentRecord | null>;
  recordOccurrence(incidentId: string, occurredAt: string): Promise<ActiveIncidentRecord | null>;
  createIncident(event: NormalizedIncidentEvent): Promise<ActiveIncidentRecord>;
}

export interface DedupDependencies {
  kv: DedupKvStore;
  repository: IncidentDedupRepository;
}

export interface DedupOptions {
  ttlSeconds?: number;
}

export type DeduplicationReason = "kv_hit" | "active_incident" | "new_incident";

export interface DeduplicationResult {
  shouldTriggerWorkflow: boolean;
  reason: DeduplicationReason;
  incident: ActiveIncidentRecord;
  kvKey: string;
}

export function buildDedupKvKey(fingerprint: string): string {
  return `${DEDUP_KV_PREFIX}${fingerprint}`;
}

/**
 * Coordinates incident deduplication across fast KV (`dedup:<fingerprint>`) and the
 * durable incident repository. Suppresses duplicate Workflow triggers during alert
 * storms while recording and incrementing occurrence counts.
 */
export async function deduplicateIncident(
  rawEvent: NormalizedIncidentEvent,
  deps: DedupDependencies,
  options: DedupOptions = {},
): Promise<DeduplicationResult> {
  const event = normalizedIncidentEventSchema.parse(rawEvent);
  const ttlSeconds = options.ttlSeconds ?? DEFAULT_DEDUP_TTL_SECONDS;

  if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
    throw new RangeError(`ttlSeconds must be a positive integer, received ${ttlSeconds}`);
  }

  const kvKey = buildDedupKvKey(event.fingerprint);
  const cachedIncidentId = await deps.kv.get(kvKey);

  if (cachedIncidentId !== null && cachedIncidentId.length > 0) {
    const updatedFromKv = await deps.repository.recordOccurrence(
      cachedIncidentId,
      event.occurredAt,
    );
    if (updatedFromKv) {
      return {
        shouldTriggerWorkflow: false,
        reason: "kv_hit",
        incident: updatedFromKv,
        kvKey,
      };
    }
  }

  const activeIncident = await deps.repository.findActiveByFingerprint(event.fingerprint);
  if (activeIncident) {
    const updatedActive =
      (await deps.repository.recordOccurrence(activeIncident.id, event.occurredAt)) ??
      activeIncident;
    await deps.kv.put(kvKey, updatedActive.id, { expirationTtl: ttlSeconds });

    return {
      shouldTriggerWorkflow: false,
      reason: "active_incident",
      incident: updatedActive,
      kvKey,
    };
  }

  const created = await deps.repository.createIncident(event);
  await deps.kv.put(kvKey, created.id, { expirationTtl: ttlSeconds });

  return {
    shouldTriggerWorkflow: true,
    reason: "new_incident",
    incident: created,
    kvKey,
  };
}
