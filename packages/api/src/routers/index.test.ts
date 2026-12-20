import { ORPCError } from "@orpc/server";
import { describe, expect, it } from "vite-plus/test";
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
  it("allows anonymous calls to public procedures", async () => {
    const client = createTestClient({ session: null });

    await expect(client.healthCheck()).resolves.toBe("OK");
  });

  it("rejects anonymous calls to protected procedures with UNAUTHORIZED", async () => {
    const client = createTestClient({ session: null });

    await expectUnauthorized(client.privateData());
  });

  it("allows authenticated calls to protected procedures", async () => {
    const session = createTestSession({
      user: {
        id: "test-user-1",
        name: "Alice Test",
        email: "alice@example.test",
      },
    });
    const client = createTestClient({ session });

    const result = await client.privateData();

    expect(result.message).toBe("This is private");
    expect(result.user.id).toBe("test-user-1");
    expect(result.user.email).toBe("alice@example.test");
  });

  it("enforces owner-scoped access across two distinct users", async () => {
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

    const { ownerClient, otherClient, anonymousClient } = createOwnershipTestClients({
      router: ownerScopedRouter,
    });

    const owned = await assertOwnerScoped({
      anonymousAction: () => anonymousClient.getResource({ id: "res-1" }),
      otherUserAction: () => otherClient.getResource({ id: "res-1" }),
      ownerAction: () => ownerClient.getResource({ id: "res-1" }),
    });

    expect(owned.title).toBe("Owner Incident");
  });
});
