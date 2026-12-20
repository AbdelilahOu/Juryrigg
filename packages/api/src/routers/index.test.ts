import { createTestDb, type TestDatabase } from "@Juryrigg/db/testing";
import { ORPCError } from "@orpc/server";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { protectedProcedure } from "../index";
import {
  assertOwnerScoped,
  createOwnershipTestClients,
  createTestClient,
  createTestSession,
  expectUnauthorized,
} from "../testing";

describe("appRouter oRPC test harness", () => {
  let testDb: TestDatabase | undefined;

  afterEach(async () => {
    await testDb?.dispose();
    testDb = undefined;
  });

  it("allows anonymous calls to public procedures", async () => {
    testDb = await createTestDb();
    const client = createTestClient({ db: testDb.db, session: null });

    await expect(client.healthCheck()).resolves.toBe("OK");
  });

  it("rejects anonymous calls to protected procedures with UNAUTHORIZED", async () => {
    testDb = await createTestDb();
    const client = createTestClient({ db: testDb.db, session: null });

    await expectUnauthorized(client.privateData());
  });

  it("allows authenticated calls to protected procedures", async () => {
    testDb = await createTestDb();
    const session = createTestSession({
      user: {
        id: "test-user-1",
        name: "Alice Test",
        email: "alice@example.test",
      },
    });
    const client = createTestClient({ db: testDb.db, session });

    const result = await client.privateData();

    expect(result.message).toBe("This is private");
    expect(result.user.id).toBe("test-user-1");
    expect(result.user.email).toBe("alice@example.test");
  });

  it("enforces owner-scoped access across two distinct users", async () => {
    testDb = await createTestDb();

    const resources = new Map<string, { id: string; ownerId: string; title: string }>([
      ["res-1", { id: "res-1", ownerId: "test-user-owner", title: "Owner Incident" }],
    ]);

    const ownerScopedRouter = {
      getResource: protectedProcedure
        .input(z.object({ id: z.string() }))
        .handler(({ context, input }) => {
          const item = resources.get(input.id);
          if (!item || item.ownerId !== context.session.user.id) {
            throw new ORPCError("FORBIDDEN");
          }
          return item;
        }),
    };

    const { ownerClient, otherClient, anonymousClient } = createOwnershipTestClients(
      testDb.db,
      ownerScopedRouter,
    );

    const owned = await assertOwnerScoped({
      anonymousAction: () => anonymousClient.getResource({ id: "res-1" }),
      otherUserAction: () => otherClient.getResource({ id: "res-1" }),
      ownerAction: () => ownerClient.getResource({ id: "res-1" }),
    });

    expect(owned.title).toBe("Owner Incident");
  });
});
