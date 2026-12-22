import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  assertOwnerScoped,
  createInMemoryTestDb,
  createOwnershipTestClients,
  expectOrpcError,
  expectUnauthorized,
  type InMemoryTestDb,
} from "../../testing";

describe("serviceMappings oRPC router", () => {
  let testDb: InMemoryTestDb;

  beforeEach(async () => {
    testDb = await createInMemoryTestDb();
  });

  afterEach(() => {
    testDb.close();
  });

  it("rejects anonymous callers on all procedures", async () => {
    const { anonymousClient } = createOwnershipTestClients({ db: testDb.db });

    await expectUnauthorized(anonymousClient.serviceMappings.list());
    await expectUnauthorized(
      anonymousClient.serviceMappings.create({
        serviceName: "api-worker",
        githubOwner: "acme",
        githubRepo: "api-worker",
      }),
    );
    await expectUnauthorized(
      anonymousClient.serviceMappings.update({
        id: "mapping-1",
        enabled: false,
      }),
    );
    await expectUnauthorized(
      anonymousClient.serviceMappings.delete({
        id: "mapping-1",
      }),
    );
  });

  it("supports create, list, update, and delete for the authenticated owner", async () => {
    const { ownerClient, ownerSession } = createOwnershipTestClients({ db: testDb.db });

    const created = await ownerClient.serviceMappings.create({
      serviceName: "checkout-worker",
      githubOwner: "acme",
      githubRepo: "checkout",
    });

    expect(created.userId).toBe(ownerSession.user.id);
    expect(created.serviceName).toBe("checkout-worker");
    expect(created.githubOwner).toBe("acme");
    expect(created.githubRepo).toBe("checkout");
    expect(created.defaultBranch).toBe("main");
    expect(created.enabled).toBe(true);

    const listed = await ownerClient.serviceMappings.list();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.id).toBe(created.id);

    const updated = await ownerClient.serviceMappings.update({
      id: created.id,
      defaultBranch: "release",
      enabled: false,
    });
    expect(updated.defaultBranch).toBe("release");
    expect(updated.enabled).toBe(false);

    const enabledOnly = await ownerClient.serviceMappings.list({ enabled: true });
    expect(enabledOnly).toHaveLength(0);

    const disabledOnly = await ownerClient.serviceMappings.list({ enabled: false });
    expect(disabledOnly).toHaveLength(1);

    const deleted = await ownerClient.serviceMappings.delete({ id: created.id });
    expect(deleted).toEqual({ id: created.id, deleted: true });

    const afterDelete = await ownerClient.serviceMappings.list();
    expect(afterDelete).toHaveLength(0);
  });

  it("rejects duplicate serviceName for the same owner with CONFLICT", async () => {
    const { ownerClient, otherClient } = createOwnershipTestClients({ db: testDb.db });

    await ownerClient.serviceMappings.create({
      serviceName: "payments-worker",
      githubOwner: "acme",
      githubRepo: "payments",
    });

    await expectOrpcError(
      ownerClient.serviceMappings.create({
        serviceName: "payments-worker",
        githubOwner: "acme",
        githubRepo: "payments-v2",
      }),
      ["CONFLICT"],
    );

    // Another user may register the same serviceName independently.
    const otherCreated = await otherClient.serviceMappings.create({
      serviceName: "payments-worker",
      githubOwner: "other-org",
      githubRepo: "payments",
    });
    expect(otherCreated.serviceName).toBe("payments-worker");
  });

  it("enforces strict ownership isolation across users on list, update, and delete", async () => {
    const { ownerClient, otherClient, anonymousClient } = createOwnershipTestClients({
      db: testDb.db,
    });

    const owned = await ownerClient.serviceMappings.create({
      serviceName: "billing-worker",
      githubOwner: "acme",
      githubRepo: "billing",
    });

    // Other user's list does not include owner's mapping.
    const otherList = await otherClient.serviceMappings.list();
    expect(otherList).toHaveLength(0);

    // Update is owner-scoped.
    const updated = await assertOwnerScoped({
      anonymousAction: () =>
        anonymousClient.serviceMappings.update({ id: owned.id, enabled: false }),
      otherUserAction: () => otherClient.serviceMappings.update({ id: owned.id, enabled: false }),
      ownerAction: () => ownerClient.serviceMappings.update({ id: owned.id, enabled: false }),
    });
    expect(updated.enabled).toBe(false);

    // Delete is owner-scoped.
    const deleted = await assertOwnerScoped({
      anonymousAction: () => anonymousClient.serviceMappings.delete({ id: owned.id }),
      otherUserAction: () => otherClient.serviceMappings.delete({ id: owned.id }),
      ownerAction: () => ownerClient.serviceMappings.delete({ id: owned.id }),
    });
    expect(deleted.deleted).toBe(true);
  });

  it("lists accessible GitHub repositories for authenticated users and rejects anonymous callers", async () => {
    const receivedQueries: Array<string | undefined> = [];
    const { ownerClient, anonymousClient } = createOwnershipTestClients({
      db: testDb.db,
      githubRepos: {
        isConfigured: () => true,
        async listAccessibleRepositories(options) {
          receivedQueries.push(options?.query);
          return [
            {
              id: 501,
              name: "edge-api",
              fullName: "acme/edge-api",
              owner: "acme",
              defaultBranch: "main",
              private: true,
              description: "Edge API worker",
              htmlUrl: "https://github.com/acme/edge-api",
              language: "TypeScript",
              pushedAt: "2026-12-21T08:00:00Z",
            },
          ];
        },
      },
    });

    await expectUnauthorized(anonymousClient.serviceMappings.listGitHubRepos());

    const result = await ownerClient.serviceMappings.listGitHubRepos({ query: "edge" });
    expect(result.configured).toBe(true);
    expect(result.repositories).toHaveLength(1);
    expect(result.repositories[0]?.fullName).toBe("acme/edge-api");
    expect(receivedQueries).toEqual(["edge"]);
  });

  it("returns configured: false when githubRepos port is missing or unconfigured", async () => {
    const { ownerClient: noPortClient } = createOwnershipTestClients({ db: testDb.db });
    expect(await noPortClient.serviceMappings.listGitHubRepos()).toEqual({
      configured: false,
      repositories: [],
    });

    const { ownerClient: unconfiguredClient } = createOwnershipTestClients({
      db: testDb.db,
      githubRepos: {
        isConfigured: () => false,
        async listAccessibleRepositories() {
          throw new Error("should not be called");
        },
      },
    });
    expect(await unconfiguredClient.serviceMappings.listGitHubRepos()).toEqual({
      configured: false,
      repositories: [],
    });
  });

  it("maps upstream GitHub repository fetch failures to BAD_GATEWAY", async () => {
    const { ownerClient } = createOwnershipTestClients({
      db: testDb.db,
      githubRepos: {
        isConfigured: () => true,
        async listAccessibleRepositories() {
          throw new Error("GitHub API returned 401: Bad credentials");
        },
      },
    });

    await expectOrpcError(ownerClient.serviceMappings.listGitHubRepos(), ["BAD_GATEWAY"]);
  });
});
