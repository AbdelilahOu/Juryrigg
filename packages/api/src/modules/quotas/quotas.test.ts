import { incidentDiagnoses } from "@Juryrigg/db/schema/incident-diagnoses";
import { incidents, type IncidentStatus } from "@Juryrigg/db/schema/incidents";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  createInMemoryTestDb,
  createOwnershipTestClients,
  expectUnauthorized,
  type InMemoryTestDb,
} from "../../testing";
import { quotaMetricSummarySchema, quotaSummaryOutputSchema } from "./quotas.schemas";
import {
  ARTIFACTS_DAILY_OPS_LIMIT,
  ARTIFACTS_FORK_OP_WEIGHT,
  ARTIFACTS_READ_OP_WEIGHT,
  ARTIFACTS_WRITE_TOKEN_OP_WEIGHT,
  checkDailyQuotaBudget,
  computeQuotaMetric,
  computeWeightedArtifactsOps,
  EXCEEDED_THRESHOLD_RATIO,
  getUserQuotaSummary,
  isClefTriageModel,
  WARNING_THRESHOLD_RATIO,
} from "./quotas.service";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

async function insertSyntheticIncident(
  testDb: InMemoryTestDb,
  overrides: {
    id: string;
    userId: string;
    status?: IncidentStatus;
    createdAt: Date;
    updatedAt?: Date;
  },
) {
  const updatedAt = overrides.updatedAt ?? overrides.createdAt;
  await testDb.db.insert(incidents).values({
    id: overrides.id,
    userId: overrides.userId,
    source: "cloudflare_logpush",
    fingerprint: `fp-${overrides.id}`,
    status: overrides.status ?? "open",
    title: `Synthetic incident ${overrides.id}`,
    errorMessage: "TypeError: Cannot read properties of undefined",
    serviceName: "demo-worker",
    createdAt: overrides.createdAt,
    updatedAt,
    firstSeenAt: overrides.createdAt,
    lastSeenAt: updatedAt,
  });
}

async function insertSyntheticDiagnosis(
  testDb: InMemoryTestDb,
  overrides: {
    id: string;
    incidentId: string;
    model: string;
    filesReadCount: number;
    createdAt: Date;
  },
) {
  await testDb.db.insert(incidentDiagnoses).values({
    id: overrides.id,
    incidentId: overrides.incidentId,
    isCodeBug: !isClefTriageModel(overrides.model),
    confidence: "high",
    reasoning: "Synthetic diagnosis reasoning for quota testing.",
    summary: isClefTriageModel(overrides.model) ? null : "Fix null guard",
    unifiedDiff: null,
    affectedFilesJson: "[]",
    filesReadCount: overrides.filesReadCount,
    model: overrides.model,
    createdAt: overrides.createdAt,
    updatedAt: overrides.createdAt,
  });
}

describe("quotas pure calculations & schemas", () => {
  it("exports ADR-005 free-tier constants and thresholds", () => {
    expect(ARTIFACTS_DAILY_OPS_LIMIT).toBe(1000);
    expect(ARTIFACTS_READ_OP_WEIGHT).toBe(0.01);
    expect(ARTIFACTS_WRITE_TOKEN_OP_WEIGHT).toBe(0.2);
    expect(ARTIFACTS_FORK_OP_WEIGHT).toBe(1.0);
    expect(WARNING_THRESHOLD_RATIO).toBe(0.75);
    expect(EXCEEDED_THRESHOLD_RATIO).toBe(0.95);
  });

  it("computes weighted Artifacts ops accurately without floating-point drift", () => {
    const result = computeWeightedArtifactsOps(15, 3);

    expect(result).toEqual({
      filesReadCount: 15,
      readOps: 0.15,
      patchedCount: 3,
      writeTokenOps: 0.6,
      forkOps: 3,
      totalWeightedOps: 3.75,
    });

    const clamped = computeWeightedArtifactsOps(-5, -2);
    expect(clamped.totalWeightedOps).toBe(0);
    expect(clamped.filesReadCount).toBe(0);
    expect(clamped.patchedCount).toBe(0);
  });

  it("classifies ok (<75%), warning (>=75%), and exceeded (>=95%) headroom thresholds", () => {
    const okMetric = computeQuotaMetric(749.99, ARTIFACTS_DAILY_OPS_LIMIT);
    expect(okMetric.status).toBe("ok");
    expect(okMetric.remaining).toBe(250.01);

    const warningBoundary = computeQuotaMetric(750, ARTIFACTS_DAILY_OPS_LIMIT);
    expect(warningBoundary).toEqual({
      used: 750,
      limit: 1000,
      remaining: 250,
      percentUsed: 75,
      status: "warning",
    });

    const justBelowExceeded = computeQuotaMetric(949.99, ARTIFACTS_DAILY_OPS_LIMIT);
    expect(justBelowExceeded.status).toBe("warning");
    expect(justBelowExceeded.remaining).toBe(50.01);

    const exceededBoundary = computeQuotaMetric(950, ARTIFACTS_DAILY_OPS_LIMIT);
    expect(exceededBoundary).toEqual({
      used: 950,
      limit: 1000,
      remaining: 50,
      percentUsed: 95,
      status: "exceeded",
    });

    const overCap = computeQuotaMetric(1250, ARTIFACTS_DAILY_OPS_LIMIT);
    expect(overCap).toEqual({
      used: 1250,
      limit: 1000,
      remaining: 0,
      percentUsed: 125,
      status: "exceeded",
    });

    expect(() => computeQuotaMetric(10, 0)).toThrow(RangeError);
    expect(() => computeQuotaMetric(10, -100)).toThrow(RangeError);
  });

  it("evaluates checkDailyQuotaBudget for ok, warning, and exceeded summaries", () => {
    const now = new Date("2026-12-20T12:00:00.000Z");
    const makeSummary = (used: number) => {
      const metric = computeQuotaMetric(used, ARTIFACTS_DAILY_OPS_LIMIT);
      return {
        window: {
          daily: "24h" as const,
          rolling: "30d" as const,
          asOf: now,
          dailyStart: new Date(now.getTime() - DAY_MS),
          rolling30dStart: new Date(now.getTime() - 30 * DAY_MS),
        },
        artifactsWeightedOps: metric,
        artifactsBreakdown: {
          filesReadCount: 0,
          readOps: 0,
          patchedCount: 0,
          writeTokenOps: 0,
          forkOps: 0,
        },
        aiDiagnosesCount: {
          daily: { generative: 0, clefTriage: 0, total: 0 },
          rolling30d: { generative: 0, clefTriage: 0, total: 0 },
        },
        incidentsCount: { active: 0, total: 0, last24h: 0, last30d: 0 },
        overallStatus: metric.status,
      };
    };

    expect(checkDailyQuotaBudget(makeSummary(100))).toEqual({
      allowed: true,
      status: "ok",
      remainingOps: 900,
      reason: null,
    });

    const warningBudget = checkDailyQuotaBudget(makeSummary(800));
    expect(warningBudget.allowed).toBe(true);
    expect(warningBudget.status).toBe("warning");
    expect(warningBudget.remainingOps).toBe(200);
    expect(warningBudget.reason).toContain("75%");

    const exceededBudget = checkDailyQuotaBudget(makeSummary(960));
    expect(exceededBudget.allowed).toBe(false);
    expect(exceededBudget.status).toBe("exceeded");
    expect(exceededBudget.remainingOps).toBe(40);
    expect(exceededBudget.reason).toContain("95%");
  });

  it("distinguishes Clef 2 triage models from generative coding models", () => {
    expect(isClefTriageModel("@cf/cloudflare/clef-2")).toBe(true);
    expect(isClefTriageModel("clef-2")).toBe(true);
    expect(isClefTriageModel("@cf/qwen/qwen2.5-coder-32b-instruct")).toBe(false);
  });

  it("rejects extra properties on strict Zod quota schemas", () => {
    const metricParse = quotaMetricSummarySchema.safeParse({
      used: 10,
      limit: 1000,
      remaining: 990,
      percentUsed: 1,
      status: "ok",
      unexpectedField: true,
    });
    expect(metricParse.success).toBe(false);
  });
});

describe("quotas service & oRPC router", () => {
  let testDb: InMemoryTestDb;

  beforeEach(async () => {
    testDb = await createInMemoryTestDb();
  });

  afterEach(() => {
    testDb.close();
  });

  it("rejects anonymous callers on quotas.summary", async () => {
    const { anonymousClient } = createOwnershipTestClients({ db: testDb.db });

    await expectUnauthorized(anonymousClient.quotas.summary());
  });

  it("returns zeroed summary with ok status for a user with no activity", async () => {
    const { ownerClient } = createOwnershipTestClients({ db: testDb.db });

    const summary = await ownerClient.quotas.summary();
    expect(quotaSummaryOutputSchema.parse(summary)).toEqual(summary);

    expect(summary.window.daily).toBe("24h");
    expect(summary.window.rolling).toBe("30d");
    expect(summary.artifactsWeightedOps).toEqual({
      used: 0,
      limit: 1000,
      remaining: 1000,
      percentUsed: 0,
      status: "ok",
    });
    expect(summary.artifactsBreakdown).toEqual({
      filesReadCount: 0,
      readOps: 0,
      patchedCount: 0,
      writeTokenOps: 0,
      forkOps: 0,
    });
    expect(summary.aiDiagnosesCount).toEqual({
      daily: { generative: 0, clefTriage: 0, total: 0 },
      rolling30d: { generative: 0, clefTriage: 0, total: 0 },
    });
    expect(summary.incidentsCount).toEqual({
      active: 0,
      total: 0,
      last24h: 0,
      last30d: 0,
    });
    expect(summary.overallStatus).toBe("ok");
  });

  it("filters 24h vs 30d windows accurately for weighted ops, Clef 2 vs generative AI, and incidents", async () => {
    const nowMs = Date.parse("2026-12-20T18:00:00.000Z");
    const within24h = new Date(nowMs - 2 * HOUR_MS);
    const fiveDaysAgo = new Date(nowMs - 5 * DAY_MS);
    const fortyDaysAgo = new Date(nowMs - 40 * DAY_MS);

    // 1) Patched within 24h -> counts as 1.2 ops (0.2 write token + 1.0 fork)
    await insertSyntheticIncident(testDb, {
      id: "inc-recent-patched",
      userId: "test-user-owner",
      status: "patched",
      createdAt: within24h,
      updatedAt: within24h,
    });
    // 2) Active incident created within 24h
    await insertSyntheticIncident(testDb, {
      id: "inc-recent-active",
      userId: "test-user-owner",
      status: "awaiting_approval",
      createdAt: within24h,
    });
    // 3) Patched 5 days ago -> inside 30d, outside 24h (should NOT count toward daily ops)
    await insertSyntheticIncident(testDb, {
      id: "inc-5d-patched",
      userId: "test-user-owner",
      status: "patched",
      createdAt: fiveDaysAgo,
      updatedAt: fiveDaysAgo,
    });
    // 4) Dismissed 40 days ago -> outside both 24h and 30d, still part of total stored incidents
    await insertSyntheticIncident(testDb, {
      id: "inc-40d-dismissed",
      userId: "test-user-owner",
      status: "dismissed",
      createdAt: fortyDaysAgo,
      updatedAt: fortyDaysAgo,
    });

    // Diagnoses within 24h: 2 generative (10 + 5 = 15 files read) + 1 Clef 2 (0 files read)
    await insertSyntheticDiagnosis(testDb, {
      id: "diag-24h-gen-1",
      incidentId: "inc-recent-patched",
      model: "@cf/qwen/qwen2.5-coder-32b-instruct",
      filesReadCount: 10,
      createdAt: within24h,
    });
    await insertSyntheticDiagnosis(testDb, {
      id: "diag-24h-gen-2",
      incidentId: "inc-recent-active",
      model: "@cf/qwen/qwen2.5-coder-32b-instruct",
      filesReadCount: 5,
      createdAt: within24h,
    });
    await insertSyntheticDiagnosis(testDb, {
      id: "diag-24h-clef-1",
      incidentId: "inc-recent-active",
      model: "@cf/cloudflare/clef-2",
      filesReadCount: 0,
      createdAt: within24h,
    });

    // Diagnoses 5 days ago (only in 30d rolling counts, NOT in 24h ops or daily AI counts)
    await insertSyntheticDiagnosis(testDb, {
      id: "diag-5d-gen",
      incidentId: "inc-5d-patched",
      model: "@cf/qwen/qwen2.5-coder-32b-instruct",
      filesReadCount: 500,
      createdAt: fiveDaysAgo,
    });
    await insertSyntheticDiagnosis(testDb, {
      id: "diag-5d-clef",
      incidentId: "inc-5d-patched",
      model: "clef-2",
      filesReadCount: 0,
      createdAt: fiveDaysAgo,
    });

    // Diagnosis 40 days ago (excluded from both 24h and 30d)
    await insertSyntheticDiagnosis(testDb, {
      id: "diag-40d-gen",
      incidentId: "inc-40d-dismissed",
      model: "@cf/qwen/qwen2.5-coder-32b-instruct",
      filesReadCount: 999,
      createdAt: fortyDaysAgo,
    });

    const summary = await getUserQuotaSummary(testDb.db, "test-user-owner", nowMs);

    expect(summary.artifactsBreakdown).toEqual({
      filesReadCount: 15,
      readOps: 0.15,
      patchedCount: 1,
      writeTokenOps: 0.2,
      forkOps: 1,
    });
    expect(summary.artifactsWeightedOps).toEqual({
      used: 1.35,
      limit: 1000,
      remaining: 998.65,
      percentUsed: 0.14,
      status: "ok",
    });
    expect(summary.aiDiagnosesCount).toEqual({
      daily: { generative: 2, clefTriage: 1, total: 3 },
      rolling30d: { generative: 3, clefTriage: 2, total: 5 },
    });
    expect(summary.incidentsCount).toEqual({
      active: 1,
      total: 4,
      last24h: 2,
      last30d: 3,
    });
    expect(summary.overallStatus).toBe("ok");
  });

  it("reports warning (>=75%) and exceeded (>=95%) status from persisted daily usage", async () => {
    const nowMs = Date.parse("2026-12-20T18:00:00.000Z");
    const recent = new Date(nowMs - HOUR_MS);

    await insertSyntheticIncident(testDb, {
      id: "inc-heavy-reads",
      userId: "test-user-owner",
      status: "diagnosing",
      createdAt: recent,
    });

    // 75,000 file reads * 0.01 = 750.0 weighted ops -> exactly 75% (warning)
    await insertSyntheticDiagnosis(testDb, {
      id: "diag-warning-load",
      incidentId: "inc-heavy-reads",
      model: "@cf/qwen/qwen2.5-coder-32b-instruct",
      filesReadCount: 75_000,
      createdAt: recent,
    });

    const warningSummary = await getUserQuotaSummary(testDb.db, "test-user-owner", nowMs);
    expect(warningSummary.artifactsWeightedOps.used).toBe(750);
    expect(warningSummary.artifactsWeightedOps.status).toBe("warning");
    expect(warningSummary.overallStatus).toBe("warning");
    expect(checkDailyQuotaBudget(warningSummary).allowed).toBe(true);

    // Add 20,000 more file reads * 0.01 = +200 ops -> 950.0 weighted ops -> 95% (exceeded)
    await insertSyntheticDiagnosis(testDb, {
      id: "diag-exceeded-load",
      incidentId: "inc-heavy-reads",
      model: "@cf/qwen/qwen2.5-coder-32b-instruct",
      filesReadCount: 20_000,
      createdAt: recent,
    });

    const exceededSummary = await getUserQuotaSummary(testDb.db, "test-user-owner", nowMs);
    expect(exceededSummary.artifactsWeightedOps.used).toBe(950);
    expect(exceededSummary.artifactsWeightedOps.remaining).toBe(50);
    expect(exceededSummary.artifactsWeightedOps.status).toBe("exceeded");
    expect(exceededSummary.overallStatus).toBe("exceeded");
    expect(checkDailyQuotaBudget(exceededSummary).allowed).toBe(false);
  });

  it("strictly isolates quota summaries between two authenticated users via oRPC", async () => {
    const { ownerClient, otherClient } = createOwnershipTestClients({ db: testDb.db });
    const recent = new Date(Date.now() - 10 * 60 * 1000);

    // Owner has heavy usage reaching exceeded (>= 950 ops)
    await insertSyntheticIncident(testDb, {
      id: "inc-owner-1",
      userId: "test-user-owner",
      status: "patched",
      createdAt: recent,
      updatedAt: recent,
    });
    await insertSyntheticDiagnosis(testDb, {
      id: "diag-owner-1",
      incidentId: "inc-owner-1",
      model: "@cf/qwen/qwen2.5-coder-32b-instruct",
      filesReadCount: 95_000,
      createdAt: recent,
    });
    await insertSyntheticDiagnosis(testDb, {
      id: "diag-owner-2",
      incidentId: "inc-owner-1",
      model: "@cf/cloudflare/clef-2",
      filesReadCount: 0,
      createdAt: recent,
    });

    // Other user has light usage (1 open incident, 4 files read = 0.04 ops)
    await insertSyntheticIncident(testDb, {
      id: "inc-other-1",
      userId: "test-user-other",
      status: "open",
      createdAt: recent,
    });
    await insertSyntheticDiagnosis(testDb, {
      id: "diag-other-1",
      incidentId: "inc-other-1",
      model: "@cf/qwen/qwen2.5-coder-32b-instruct",
      filesReadCount: 4,
      createdAt: recent,
    });

    const [ownerSummary, otherSummary] = await Promise.all([
      ownerClient.quotas.summary(),
      otherClient.quotas.summary(),
    ]);

    expect(ownerSummary.artifactsBreakdown.filesReadCount).toBe(95_000);
    expect(ownerSummary.artifactsBreakdown.patchedCount).toBe(1);
    expect(ownerSummary.artifactsWeightedOps.used).toBe(951.2);
    expect(ownerSummary.overallStatus).toBe("exceeded");
    expect(ownerSummary.aiDiagnosesCount.daily).toEqual({
      generative: 1,
      clefTriage: 1,
      total: 2,
    });
    expect(ownerSummary.incidentsCount).toEqual({
      active: 0,
      total: 1,
      last24h: 1,
      last30d: 1,
    });

    expect(otherSummary.artifactsBreakdown.filesReadCount).toBe(4);
    expect(otherSummary.artifactsBreakdown.patchedCount).toBe(0);
    expect(otherSummary.artifactsWeightedOps.used).toBe(0.04);
    expect(otherSummary.overallStatus).toBe("ok");
    expect(otherSummary.aiDiagnosesCount.daily).toEqual({
      generative: 1,
      clefTriage: 0,
      total: 1,
    });
    expect(otherSummary.incidentsCount).toEqual({
      active: 1,
      total: 1,
      last24h: 1,
      last30d: 1,
    });
  });
});
