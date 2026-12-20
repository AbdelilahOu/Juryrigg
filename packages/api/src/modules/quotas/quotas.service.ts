import type { Database } from "@Juryrigg/db";
import { incidentDiagnoses } from "@Juryrigg/db/schema/incident-diagnoses";
import { incidents, type IncidentStatus } from "@Juryrigg/db/schema/incidents";
import { and, eq, gte } from "drizzle-orm";

import type {
  ArtifactsOpsBreakdown,
  QuotaMetricSummary,
  QuotaStatus,
  QuotaSummaryOutput,
} from "./quotas.schemas";

export const ARTIFACTS_DAILY_OPS_LIMIT = 1000;
export const ARTIFACTS_READ_OP_WEIGHT = 0.01;
export const ARTIFACTS_WRITE_TOKEN_OP_WEIGHT = 0.2;
export const ARTIFACTS_FORK_OP_WEIGHT = 1.0;
export const WARNING_THRESHOLD_RATIO = 0.75;
export const EXCEEDED_THRESHOLD_RATIO = 0.95;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DAILY_WINDOW_MS = MS_PER_DAY;
const ROLLING_30D_WINDOW_MS = 30 * MS_PER_DAY;

const TERMINAL_INCIDENT_STATUSES: ReadonlySet<IncidentStatus> = new Set([
  "patched",
  "rejected",
  "dismissed",
]);

const QUOTA_STATUS_SEVERITY: Record<QuotaStatus, number> = {
  ok: 0,
  warning: 1,
  exceeded: 2,
};

function roundOps(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function roundPercent(value: number): number {
  return Math.round(value * 100) / 100;
}

export function isClefTriageModel(model: string): boolean {
  const normalized = model.trim().toLowerCase();
  return (
    normalized === "@cf/cloudflare/clef-2" ||
    normalized === "clef-2" ||
    normalized.includes("clef-2")
  );
}

export function getWorstQuotaStatus(statuses: readonly QuotaStatus[]): QuotaStatus {
  let worst: QuotaStatus = "ok";
  for (const status of statuses) {
    if (QUOTA_STATUS_SEVERITY[status] > QUOTA_STATUS_SEVERITY[worst]) {
      worst = status;
    }
  }
  return worst;
}

export interface WeightedArtifactsOpsResult extends ArtifactsOpsBreakdown {
  totalWeightedOps: number;
}

export function computeWeightedArtifactsOps(
  filesReadCount: number,
  patchedCount: number,
): WeightedArtifactsOpsResult {
  const safeFilesReadCount = Math.max(0, Math.trunc(filesReadCount));
  const safePatchedCount = Math.max(0, Math.trunc(patchedCount));

  const readOps = roundOps(safeFilesReadCount * ARTIFACTS_READ_OP_WEIGHT);
  const writeTokenOps = roundOps(safePatchedCount * ARTIFACTS_WRITE_TOKEN_OP_WEIGHT);
  const forkOps = roundOps(safePatchedCount * ARTIFACTS_FORK_OP_WEIGHT);
  const totalWeightedOps = roundOps(readOps + writeTokenOps + forkOps);

  return {
    filesReadCount: safeFilesReadCount,
    readOps,
    patchedCount: safePatchedCount,
    writeTokenOps,
    forkOps,
    totalWeightedOps,
  };
}

export function computeQuotaMetric(used: number, limit: number): QuotaMetricSummary {
  if (!Number.isFinite(limit) || limit <= 0) {
    throw new RangeError("Quota limit must be a positive finite number");
  }

  const safeUsed = Number.isFinite(used) ? Math.max(0, used) : 0;
  const ratio = safeUsed / limit;

  let status: QuotaStatus = "ok";
  if (ratio >= EXCEEDED_THRESHOLD_RATIO) {
    status = "exceeded";
  } else if (ratio >= WARNING_THRESHOLD_RATIO) {
    status = "warning";
  }

  return {
    used: roundOps(safeUsed),
    limit,
    remaining: roundOps(Math.max(0, limit - safeUsed)),
    percentUsed: roundPercent(ratio * 100),
    status,
  };
}

export interface DailyQuotaBudgetCheck {
  allowed: boolean;
  status: QuotaStatus;
  remainingOps: number;
  reason: string | null;
}

export function checkDailyQuotaBudget(summary: QuotaSummaryOutput): DailyQuotaBudgetCheck {
  const status = getWorstQuotaStatus([summary.overallStatus, summary.artifactsWeightedOps.status]);
  const remainingOps = summary.artifactsWeightedOps.remaining;

  if (status === "exceeded") {
    return {
      allowed: false,
      status,
      remainingOps,
      reason: "Daily Cloudflare Artifacts free-tier quota threshold (>=95%) reached.",
    };
  }

  if (status === "warning") {
    return {
      allowed: true,
      status,
      remainingOps,
      reason: "Approaching daily Cloudflare Artifacts free-tier quota (>=75%).",
    };
  }

  return {
    allowed: true,
    status,
    remainingOps,
    reason: null,
  };
}

export async function getUserQuotaSummary(
  db: Database,
  userId: string,
  nowMs: number = Date.now(),
): Promise<QuotaSummaryOutput> {
  const dailyStartMs = nowMs - DAILY_WINDOW_MS;
  const rolling30dStartMs = nowMs - ROLLING_30D_WINDOW_MS;

  const asOf = new Date(nowMs);
  const dailyStart = new Date(dailyStartMs);
  const rolling30dStart = new Date(rolling30dStartMs);

  const [userIncidents, rollingDiagnoses] = await Promise.all([
    db
      .select({
        id: incidents.id,
        status: incidents.status,
        createdAt: incidents.createdAt,
        updatedAt: incidents.updatedAt,
      })
      .from(incidents)
      .where(eq(incidents.userId, userId)),
    db
      .select({
        filesReadCount: incidentDiagnoses.filesReadCount,
        model: incidentDiagnoses.model,
        createdAt: incidentDiagnoses.createdAt,
      })
      .from(incidentDiagnoses)
      .innerJoin(incidents, eq(incidentDiagnoses.incidentId, incidents.id))
      .where(and(eq(incidents.userId, userId), gte(incidentDiagnoses.createdAt, rolling30dStart))),
  ]);

  let activeIncidents = 0;
  let incidentsLast24h = 0;
  let incidentsLast30d = 0;
  let patchedLast24h = 0;

  for (const incident of userIncidents) {
    if (!TERMINAL_INCIDENT_STATUSES.has(incident.status)) {
      activeIncidents += 1;
    }

    const createdAtMs = incident.createdAt.getTime();
    if (createdAtMs <= nowMs) {
      if (createdAtMs >= dailyStartMs) {
        incidentsLast24h += 1;
      }
      if (createdAtMs >= rolling30dStartMs) {
        incidentsLast30d += 1;
      }
    }

    const updatedAtMs = incident.updatedAt.getTime();
    if (incident.status === "patched" && updatedAtMs >= dailyStartMs && updatedAtMs <= nowMs) {
      patchedLast24h += 1;
    }
  }

  let dailyFilesReadCount = 0;
  let dailyGenerative = 0;
  let dailyClefTriage = 0;
  let rolling30dGenerative = 0;
  let rolling30dClefTriage = 0;

  for (const diagnosis of rollingDiagnoses) {
    const createdAtMs = diagnosis.createdAt.getTime();
    if (createdAtMs > nowMs) {
      continue;
    }

    const isClef = isClefTriageModel(diagnosis.model);
    if (isClef) {
      rolling30dClefTriage += 1;
    } else {
      rolling30dGenerative += 1;
    }

    if (createdAtMs >= dailyStartMs) {
      if (isClef) {
        dailyClefTriage += 1;
      } else {
        dailyGenerative += 1;
      }
      dailyFilesReadCount += Math.max(0, diagnosis.filesReadCount);
    }
  }

  const ops = computeWeightedArtifactsOps(dailyFilesReadCount, patchedLast24h);
  const artifactsWeightedOps = computeQuotaMetric(ops.totalWeightedOps, ARTIFACTS_DAILY_OPS_LIMIT);
  const overallStatus = getWorstQuotaStatus([artifactsWeightedOps.status]);

  return {
    window: {
      daily: "24h",
      rolling: "30d",
      asOf,
      dailyStart,
      rolling30dStart,
    },
    artifactsWeightedOps,
    artifactsBreakdown: {
      filesReadCount: ops.filesReadCount,
      readOps: ops.readOps,
      patchedCount: ops.patchedCount,
      writeTokenOps: ops.writeTokenOps,
      forkOps: ops.forkOps,
    },
    aiDiagnosesCount: {
      daily: {
        generative: dailyGenerative,
        clefTriage: dailyClefTriage,
        total: dailyGenerative + dailyClefTriage,
      },
      rolling30d: {
        generative: rolling30dGenerative,
        clefTriage: rolling30dClefTriage,
        total: rolling30dGenerative + rolling30dClefTriage,
      },
    },
    incidentsCount: {
      active: activeIncidents,
      total: userIncidents.length,
      last24h: incidentsLast24h,
      last30d: incidentsLast30d,
    },
    overallStatus,
  };
}
