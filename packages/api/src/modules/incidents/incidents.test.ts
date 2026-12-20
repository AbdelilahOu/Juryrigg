import { incidents } from "@Juryrigg/db/schema/incidents";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  assertOwnerScoped,
  createInMemoryTestDb,
  createOwnershipTestClients,
  expectOrpcError,
  expectUnauthorized,
  type InMemoryTestDb,
} from "../../testing";
import { persistIncidentDiagnosis, recordIncidentPatchResult } from "./incidents.service";

describe("incidents oRPC router", () => {
  let testDb: InMemoryTestDb;

  beforeEach(async () => {
    testDb = await createInMemoryTestDb();
  });

  afterEach(() => {
    testDb.close();
  });

  async function seedIncident(overrides: {
    id: string;
    userId: string;
    serviceMappingId?: string | null;
    source?: "cloudflare_logpush" | "github_webhook";
    status?: "open" | "dismissed";
    title?: string;
    lastSeenAt?: Date;
  }) {
    const now = overrides.lastSeenAt ?? new Date();
    const [row] = await testDb.db
      .insert(incidents)
      .values({
        id: overrides.id,
        userId: overrides.userId,
        serviceMappingId: overrides.serviceMappingId ?? null,
        source: overrides.source ?? "cloudflare_logpush",
        fingerprint: "a".repeat(64),
        status: overrides.status ?? "open",
        title: overrides.title ?? "checkout-worker: TypeError: Cannot read properties of undefined",
        errorMessage: "TypeError: Cannot read properties of undefined",
        serviceName: "checkout-worker",
        githubOwner: "acme",
        githubRepo: "checkout",
        occurrenceCount: 1,
        firstSeenAt: now,
        lastSeenAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    return row!;
  }

  it("rejects anonymous callers on all procedures", async () => {
    const { anonymousClient } = createOwnershipTestClients({ db: testDb.db });

    await expectUnauthorized(anonymousClient.incidents.list());
    await expectUnauthorized(anonymousClient.incidents.getById({ id: "inc-1" }));
    await expectUnauthorized(anonymousClient.incidents.getWithDiagnoses({ id: "inc-1" }));
    await expectUnauthorized(anonymousClient.incidents.dismiss({ id: "inc-1" }));
  });

  it("lists incidents scoped to the owner with optional filters ordered by lastSeenAt desc", async () => {
    const { ownerClient, ownerSession, otherSession } = createOwnershipTestClients({
      db: testDb.db,
    });

    await seedIncident({
      id: "inc-older",
      userId: ownerSession.user.id,
      source: "cloudflare_logpush",
      status: "open",
      lastSeenAt: new Date("2026-01-01T10:00:00.000Z"),
    });
    await seedIncident({
      id: "inc-newer",
      userId: ownerSession.user.id,
      source: "github_webhook",
      status: "dismissed",
      lastSeenAt: new Date("2026-01-02T10:00:00.000Z"),
    });
    await seedIncident({
      id: "inc-other-user",
      userId: otherSession.user.id,
      source: "cloudflare_logpush",
      status: "open",
      lastSeenAt: new Date("2026-01-03T10:00:00.000Z"),
    });

    const allOwned = await ownerClient.incidents.list();
    expect(allOwned.map((item) => item.id)).toEqual(["inc-newer", "inc-older"]);

    const openOnly = await ownerClient.incidents.list({ status: "open" });
    expect(openOnly.map((item) => item.id)).toEqual(["inc-older"]);

    const githubOnly = await ownerClient.incidents.list({ source: "github_webhook" });
    expect(githubOnly.map((item) => item.id)).toEqual(["inc-newer"]);
  });

  it("enforces strict ownership on getById and dismiss", async () => {
    const { ownerClient, otherClient, anonymousClient, ownerSession } = createOwnershipTestClients({
      db: testDb.db,
    });

    const owned = await seedIncident({
      id: "inc-owner-1",
      userId: ownerSession.user.id,
    });

    const fetched = await assertOwnerScoped({
      anonymousAction: () => anonymousClient.incidents.getById({ id: owned.id }),
      otherUserAction: () => otherClient.incidents.getById({ id: owned.id }),
      ownerAction: () => ownerClient.incidents.getById({ id: owned.id }),
    });
    expect(fetched.id).toBe(owned.id);
    expect(fetched.status).toBe("open");

    const dismissed = await assertOwnerScoped({
      anonymousAction: () => anonymousClient.incidents.dismiss({ id: owned.id }),
      otherUserAction: () => otherClient.incidents.dismiss({ id: owned.id }),
      ownerAction: () => ownerClient.incidents.dismiss({ id: owned.id }),
    });
    expect(dismissed.id).toBe(owned.id);
    expect(dismissed.status).toBe("dismissed");
  });

  it("persists patch metadata and transitions status to patched via recordIncidentPatchResult", async () => {
    const { ownerClient, ownerSession } = createOwnershipTestClients({
      db: testDb.db,
    });

    const seeded = await seedIncident({
      id: "inc-patch-1",
      userId: ownerSession.user.id,
    });

    const before = await ownerClient.incidents.getById({ id: seeded.id });
    expect(before.patchBranch).toBeNull();
    expect(before.patchCommitSha).toBeNull();
    expect(before.patchPrUrl).toBeNull();

    const patchedAt = new Date("2026-06-01T12:10:00.000Z");
    const updated = await recordIncidentPatchResult(
      testDb.db,
      seeded.id,
      {
        patchBranch: "juryrigg/fix-inc-patch-1",
        patchCommitSha: "abcdef1234567890abcdef1234567890abcdef12",
        patchPrUrl: "https://github.com/acme/checkout/pull/101",
      },
      patchedAt,
    );

    expect(updated).not.toBeNull();
    expect(updated?.status).toBe("patched");
    expect(updated?.patchBranch).toBe("juryrigg/fix-inc-patch-1");
    expect(updated?.patchCommitSha).toBe("abcdef1234567890abcdef1234567890abcdef12");
    expect(updated?.patchPrUrl).toBe("https://github.com/acme/checkout/pull/101");

    const fetched = await ownerClient.incidents.getById({ id: seeded.id });
    expect(fetched.status).toBe("patched");
    expect(fetched.patchBranch).toBe("juryrigg/fix-inc-patch-1");
    expect(fetched.patchCommitSha).toBe("abcdef1234567890abcdef1234567890abcdef12");
    expect(fetched.patchPrUrl).toBe("https://github.com/acme/checkout/pull/101");

    const missing = await recordIncidentPatchResult(testDb.db, "inc-does-not-exist", {
      patchBranch: "juryrigg/fix-missing",
      patchCommitSha: "1234567",
      patchPrUrl: "https://github.com/acme/checkout/pull/102",
    });
    expect(missing).toBeNull();
  });

  it("returns incident with diagnoses ordered newest-first and enforces NOT_FOUND ownership scoping", async () => {
    const { ownerClient, otherClient, anonymousClient, ownerSession } = createOwnershipTestClients({
      db: testDb.db,
    });

    const owned = await seedIncident({
      id: "inc-diag-1",
      userId: ownerSession.user.id,
    });

    const emptyDetail = await ownerClient.incidents.getWithDiagnoses({ id: owned.id });
    expect(emptyDetail.incident.id).toBe(owned.id);
    expect(emptyDetail.diagnoses).toEqual([]);

    await persistIncidentDiagnosis(testDb.db, {
      id: "diag-older",
      incidentId: owned.id,
      isCodeBug: false,
      confidence: "low",
      reasoning: "Initial heuristic check found transient timeout",
      summary: null,
      unifiedDiff: null,
      affectedFiles: [],
      filesReadCount: 1,
      model: "@cf/qwen/qwen2.5-coder-32b-instruct",
      now: new Date("2026-06-01T10:00:00.000Z"),
    });

    await persistIncidentDiagnosis(testDb.db, {
      id: "diag-newer",
      incidentId: owned.id,
      isCodeBug: true,
      confidence: "high",
      reasoning: "Null dereference on missing cart item in checkout handler",
      summary: "Guard against undefined cart item before reading price",
      unifiedDiff:
        "--- a/src/checkout.ts\n+++ b/src/checkout.ts\n@@ -1 +1 @@\n-item.price\n+item?.price ?? 0",
      affectedFiles: ["src/checkout.ts", "src/cart.ts"],
      filesReadCount: 3,
      model: "@cf/qwen/qwen2.5-coder-32b-instruct",
      now: new Date("2026-06-01T11:00:00.000Z"),
    });

    const detail = await assertOwnerScoped({
      anonymousAction: () => anonymousClient.incidents.getWithDiagnoses({ id: owned.id }),
      otherUserAction: () => otherClient.incidents.getWithDiagnoses({ id: owned.id }),
      ownerAction: () => ownerClient.incidents.getWithDiagnoses({ id: owned.id }),
      deniedCodes: ["NOT_FOUND"],
    });

    expect(detail.incident.id).toBe(owned.id);
    expect(detail.diagnoses.map((d) => d.id)).toEqual(["diag-newer", "diag-older"]);
    expect(detail.diagnoses[0]?.affectedFiles).toEqual(["src/checkout.ts", "src/cart.ts"]);
    expect(detail.diagnoses[0]?.isCodeBug).toBe(true);
    expect(detail.diagnoses[0]?.confidence).toBe("high");
    expect(detail.diagnoses[1]?.affectedFiles).toEqual([]);

    await expectOrpcError(ownerClient.incidents.getWithDiagnoses({ id: "inc-missing" }), [
      "NOT_FOUND",
    ]);
  });
});
