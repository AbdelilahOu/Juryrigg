import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  createInMemoryTestDb,
  createOwnershipTestClients,
  expectOrpcError,
  expectUnauthorized,
  type InMemoryTestDb,
} from "../../testing";
import { DEFAULT_USER_POLICY } from "./policies.schemas";

describe("policies oRPC router", () => {
  let testDb: InMemoryTestDb;

  beforeEach(async () => {
    testDb = await createInMemoryTestDb();
  });

  afterEach(() => {
    testDb.close();
  });

  it("rejects anonymous callers on all procedures", async () => {
    const { anonymousClient } = createOwnershipTestClients({ db: testDb.db });

    await expectUnauthorized(anonymousClient.policies.get());
    await expectUnauthorized(
      anonymousClient.policies.update({ approvalEmail: "alerts@example.test" }),
    );
  });

  it("returns default policy values when no row exists yet", async () => {
    const { ownerClient, ownerSession } = createOwnershipTestClients({ db: testDb.db });

    const policy = await ownerClient.policies.get();

    expect(policy).toEqual({
      userId: ownerSession.user.id,
      approvalEmail: DEFAULT_USER_POLICY.approvalEmail,
      emailNotificationsEnabled: DEFAULT_USER_POLICY.emailNotificationsEnabled,
      patchableThreshold: DEFAULT_USER_POLICY.patchableThreshold,
      maxFilesPerIncident: DEFAULT_USER_POLICY.maxFilesPerIncident,
      createdAt: null,
      updatedAt: null,
    });
  });

  it("creates, partially updates, and clears approvalEmail via upsert", async () => {
    const { ownerClient, ownerSession } = createOwnershipTestClients({ db: testDb.db });

    const created = await ownerClient.policies.update({
      approvalEmail: "  oncall@example.test  ",
      emailNotificationsEnabled: false,
      patchableThreshold: 0.75,
      maxFilesPerIncident: 12,
    });

    expect(created.userId).toBe(ownerSession.user.id);
    expect(created.approvalEmail).toBe("oncall@example.test");
    expect(created.emailNotificationsEnabled).toBe(false);
    expect(created.patchableThreshold).toBe(0.75);
    expect(created.maxFilesPerIncident).toBe(12);
    expect(created.createdAt).toBeInstanceOf(Date);
    expect(created.updatedAt).toBeInstanceOf(Date);

    const partial = await ownerClient.policies.update({
      maxFilesPerIncident: 5,
    });

    expect(partial.approvalEmail).toBe("oncall@example.test");
    expect(partial.emailNotificationsEnabled).toBe(false);
    expect(partial.patchableThreshold).toBe(0.75);
    expect(partial.maxFilesPerIncident).toBe(5);

    const cleared = await ownerClient.policies.update({
      approvalEmail: null,
      emailNotificationsEnabled: true,
    });

    expect(cleared.approvalEmail).toBeNull();
    expect(cleared.emailNotificationsEnabled).toBe(true);
    expect(cleared.patchableThreshold).toBe(0.75);
    expect(cleared.maxFilesPerIncident).toBe(5);

    const fetched = await ownerClient.policies.get();
    expect(fetched.approvalEmail).toBeNull();
    expect(fetched.emailNotificationsEnabled).toBe(true);
    expect(fetched.patchableThreshold).toBe(0.75);
    expect(fetched.maxFilesPerIncident).toBe(5);
  });

  it("isolates policy reads and writes between distinct users", async () => {
    const { ownerClient, otherClient, ownerSession, otherSession } = createOwnershipTestClients({
      db: testDb.db,
    });

    await ownerClient.policies.update({
      approvalEmail: "owner-alerts@example.test",
      emailNotificationsEnabled: false,
      patchableThreshold: 0.85,
      maxFilesPerIncident: 15,
    });

    const otherDefault = await otherClient.policies.get();
    expect(otherDefault.userId).toBe(otherSession.user.id);
    expect(otherDefault.approvalEmail).toBeNull();
    expect(otherDefault.emailNotificationsEnabled).toBe(true);
    expect(otherDefault.patchableThreshold).toBe(0.5);
    expect(otherDefault.maxFilesPerIncident).toBe(8);

    await otherClient.policies.update({
      approvalEmail: "other-alerts@example.test",
      patchableThreshold: 0.25,
      maxFilesPerIncident: 3,
    });

    const ownerFetched = await ownerClient.policies.get();
    expect(ownerFetched.userId).toBe(ownerSession.user.id);
    expect(ownerFetched.approvalEmail).toBe("owner-alerts@example.test");
    expect(ownerFetched.emailNotificationsEnabled).toBe(false);
    expect(ownerFetched.patchableThreshold).toBe(0.85);
    expect(ownerFetched.maxFilesPerIncident).toBe(15);
  });

  it("enforces strict validation bounds on email, threshold, maxFilesPerIncident, and extra keys", async () => {
    const { ownerClient } = createOwnershipTestClients({ db: testDb.db });

    await expectOrpcError(ownerClient.policies.update({ approvalEmail: "not-an-email" }), [
      "BAD_REQUEST",
    ]);
    await expectOrpcError(ownerClient.policies.update({ approvalEmail: "" }), ["BAD_REQUEST"]);
    await expectOrpcError(ownerClient.policies.update({ patchableThreshold: 0.05 }), [
      "BAD_REQUEST",
    ]);
    await expectOrpcError(ownerClient.policies.update({ patchableThreshold: 0.99 }), [
      "BAD_REQUEST",
    ]);
    await expectOrpcError(ownerClient.policies.update({ maxFilesPerIncident: 0 }), ["BAD_REQUEST"]);
    await expectOrpcError(ownerClient.policies.update({ maxFilesPerIncident: 21 }), [
      "BAD_REQUEST",
    ]);
    await expectOrpcError(ownerClient.policies.update({ maxFilesPerIncident: 4.5 }), [
      "BAD_REQUEST",
    ]);
    await expectOrpcError(
      ownerClient.policies.update({
        maxFilesPerIncident: 5,
        userId: "test-user-other",
      } as unknown as Parameters<typeof ownerClient.policies.update>[0]),
      ["BAD_REQUEST"],
    );
  });
});
