import { incidents } from "@Juryrigg/db/schema/incidents";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  assertOwnerScoped,
  createInMemoryTestDb,
  createOwnershipTestClients,
  expectUnauthorized,
  type InMemoryTestDb,
} from "../../testing";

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
});
