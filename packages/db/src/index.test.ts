import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { session, user } from "./schema";
import { createTestDb, type TestDatabase } from "./testing";

describe("D1 test harness", () => {
  let testDb: TestDatabase | undefined;

  afterEach(async () => {
    await testDb?.dispose();
    testDb = undefined;
  });

  it("replays generated Drizzle migrations into in-memory Miniflare D1", async () => {
    testDb = await createTestDb();

    expect(testDb.appliedMigrations.length).toBeGreaterThan(0);

    const tablesResult = await testDb.d1
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all<{ name: string }>();
    const tableNames = tablesResult.results.map((row) => row.name);

    expect(tableNames).toEqual(
      expect.arrayContaining(["account", "session", "user", "verification"]),
    );
  });

  it("supports Drizzle queries, relations, and foreign-key cascades on replayed schema", async () => {
    testDb = await createTestDb();

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 60_000);

    await testDb.db.insert(user).values({
      id: "test-user-1",
      name: "Alice Test",
      email: "alice@example.test",
      emailVerified: true,
    });

    await testDb.db.insert(session).values({
      id: "test-session-1",
      userId: "test-user-1",
      token: "test-token-1",
      expiresAt,
      updatedAt: now,
    });

    const foundUser = await testDb.db.query.user.findFirst({
      where: { id: "test-user-1" },
      with: { sessions: true },
    });

    expect(foundUser?.email).toBe("alice@example.test");
    expect(foundUser?.sessions).toHaveLength(1);
    expect(foundUser?.sessions[0]?.token).toBe("test-token-1");

    await testDb.db.delete(user).where(eq(user.id, "test-user-1"));

    const remainingSessions = await testDb.db
      .select()
      .from(session)
      .where(eq(session.userId, "test-user-1"));
    expect(remainingSessions).toHaveLength(0);
  });
});
