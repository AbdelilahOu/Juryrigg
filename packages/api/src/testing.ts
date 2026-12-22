import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { fileURLToPath } from "node:url";

import type { Session } from "@Juryrigg/auth";
import { createDb, type Database } from "@Juryrigg/db";
import { user } from "@Juryrigg/db/schema/auth";
import {
  createRouterClient,
  ORPCError,
  type AnyRouter,
  type InferRouterInitialContext,
  type RouterClient,
} from "@orpc/server";
import { expect } from "vite-plus/test";

import type { Context } from "./context";
import type { DedupKvStore } from "./modules/ingestion/dedup.service";
import type { GitHubRepositoriesPort } from "./modules/service-mappings/service-mappings.ports";
import { appRouter, type AppRouter } from "./routers/index";

export type TestSessionOverrides = {
  user?: Partial<Session["user"]>;
  session?: Partial<Session["session"]>;
};

export function createTestSession(overrides: TestSessionOverrides = {}): Session {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 60 * 60 * 1000);
  const userId = overrides.user?.id ?? "test-user-1";

  return {
    user: {
      id: userId,
      name: "Test User",
      email: `${userId}@example.test`,
      emailVerified: true,
      image: null,
      createdAt: now,
      updatedAt: now,
      ...overrides.user,
    },
    session: {
      id: `test-session-${userId}`,
      userId,
      token: `test-token-${userId}`,
      expiresAt,
      createdAt: now,
      updatedAt: now,
      ipAddress: null,
      userAgent: null,
      ...overrides.session,
    },
  };
}

/**
 * Creates a default Database stub for in-process oRPC tests that do not hit D1 directly.
 * Accessing any property on the stub throws a clear error prompting the test to inject a fake `db`.
 */
export function createTestDbStub(): Database {
  return new Proxy({} as Database, {
    get(_target, property) {
      throw new Error(
        `Unexpected database access ("${String(property)}") on default test db stub. Pass a mock/fake db to createTestClient({ db }).`,
      );
    },
  });
}

export type CreateTestClientOptions<TRouter extends AnyRouter = AppRouter> = {
  db?: Database;
  session?: Session | null;
  githubRepos?: GitHubRepositoriesPort;
  router?: TRouter;
};

/**
 * Creates an in-process oRPC router client with `{ session, db }` context.
 * Pass `session: null` (or omit it) to test anonymous calls, or a `Session` for authenticated calls.
 */
export function createTestClient<TRouter extends AnyRouter = AppRouter>(
  options: CreateTestClientOptions<TRouter> = {},
): RouterClient<TRouter> {
  const router = (options.router ?? appRouter) as TRouter;
  const context: Context = {
    db: options.db ?? createTestDbStub(),
    session: options.session ?? null,
    githubRepos: options.githubRepos,
  };

  return createRouterClient(router, {
    context: context as InferRouterInitialContext<TRouter>,
  });
}

export type CreateOwnershipTestClientsOptions<TRouter extends AnyRouter = AppRouter> = {
  db?: Database;
  githubRepos?: GitHubRepositoriesPort;
  router?: TRouter;
};

export type OwnershipTestClients<TRouter extends AnyRouter = AppRouter> = {
  ownerSession: Session;
  otherSession: Session;
  ownerClient: RouterClient<TRouter>;
  otherClient: RouterClient<TRouter>;
  anonymousClient: RouterClient<TRouter>;
};

export function createOwnershipTestClients<TRouter extends AnyRouter = AppRouter>(
  options: CreateOwnershipTestClientsOptions<TRouter> = {},
): OwnershipTestClients<TRouter> {
  const db = options.db ?? createTestDbStub();
  const ownerSession = createTestSession({
    user: {
      id: "test-user-owner",
      name: "Owner Test",
      email: "owner@example.test",
    },
  });
  const otherSession = createTestSession({
    user: {
      id: "test-user-other",
      name: "Other Test",
      email: "other@example.test",
    },
  });

  return {
    ownerSession,
    otherSession,
    ownerClient: createTestClient({
      db,
      session: ownerSession,
      githubRepos: options.githubRepos,
      router: options.router,
    }),
    otherClient: createTestClient({
      db,
      session: otherSession,
      githubRepos: options.githubRepos,
      router: options.router,
    }),
    anonymousClient: createTestClient({
      db,
      session: null,
      githubRepos: options.githubRepos,
      router: options.router,
    }),
  };
}

export async function expectOrpcError(
  promise: Promise<unknown>,
  expectedCodes: readonly string[],
): Promise<ORPCError<string, unknown>> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }

  expect(caught).toBeInstanceOf(ORPCError);
  const orpcError = caught as ORPCError<string, unknown>;
  expect(expectedCodes).toContain(orpcError.code);
  return orpcError;
}

export async function expectUnauthorized(
  promise: Promise<unknown>,
): Promise<ORPCError<string, unknown>> {
  return expectOrpcError(promise, ["UNAUTHORIZED"]);
}

export async function expectForbiddenOrNotFound(
  promise: Promise<unknown>,
  allowedCodes: readonly ("FORBIDDEN" | "NOT_FOUND")[] = ["FORBIDDEN", "NOT_FOUND"],
): Promise<ORPCError<string, unknown>> {
  return expectOrpcError(promise, allowedCodes);
}

export type AssertOwnerScopedOptions<TResult> = {
  ownerAction: () => Promise<TResult>;
  otherUserAction: () => Promise<unknown>;
  anonymousAction?: () => Promise<unknown>;
  deniedCodes?: readonly ("FORBIDDEN" | "NOT_FOUND")[];
};

/**
 * Verifies that an owner-scoped procedure succeeds for the resource owner,
 * rejects another authenticated user with FORBIDDEN/NOT_FOUND, and optionally
 * rejects an anonymous caller with UNAUTHORIZED.
 */
export async function assertOwnerScoped<TResult>(
  options: AssertOwnerScopedOptions<TResult>,
): Promise<TResult> {
  if (options.anonymousAction) {
    await expectUnauthorized(options.anonymousAction());
  }

  await expectForbiddenOrNotFound(options.otherUserAction(), options.deniedCodes);

  return options.ownerAction();
}

function toSqlValue(value: unknown): SQLInputValue {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value === "boolean") {
    return value ? 1 : 0;
  }
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "bigint" ||
    value instanceof Uint8Array
  ) {
    return value;
  }
  return String(value);
}

function createSqliteD1Shim(sqlite: DatabaseSync): D1Database {
  const createPrepared = (query: string, params: SQLInputValue[] = []): D1PreparedStatement => {
    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) {
        return createPrepared(query, values.map(toSqlValue));
      },
      async first<T = unknown>(colName?: string): Promise<T | null> {
        const prepared = sqlite.prepare(query);
        const row = prepared.get(...params) as Record<string, unknown> | undefined;
        if (!row) {
          return null;
        }
        if (colName !== undefined) {
          return (row[colName] as T) ?? null;
        }
        return { ...row } as T;
      },
      async run<T = Record<string, unknown>>() {
        const prepared = sqlite.prepare(query);
        const info = prepared.run(...params);
        return {
          results: [] as T[],
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: 0,
            rows_written: Number(info.changes ?? 0),
            last_row_id: Number(info.lastInsertRowid ?? 0),
            changed_db: Number(info.changes ?? 0) > 0,
            changes: Number(info.changes ?? 0),
          },
        };
      },
      async all<T = Record<string, unknown>>() {
        const prepared = sqlite.prepare(query);
        const rows = prepared.all(...params) as Record<string, unknown>[];
        return {
          results: rows.map((row) => ({ ...row }) as T),
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: rows.length,
            rows_written: 0,
            last_row_id: 0,
            changed_db: false,
            changes: 0,
          },
        };
      },
      raw: (async <T = unknown[]>(options?: { columnNames?: boolean }) => {
        const prepared = sqlite.prepare(query);
        const rows = prepared.all(...params) as Record<string, unknown>[];
        const values = rows.map((row) => Object.values(row)) as T[];
        if (options?.columnNames) {
          const columns = rows[0] ? Object.keys(rows[0]) : [];
          return [columns, ...values] as unknown as [string[], ...T[]];
        }
        return values;
      }) as D1PreparedStatement["raw"],
    };
    return stmt;
  };

  return {
    prepare(query: string) {
      return createPrepared(query);
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]) {
      const results = [];
      for (const stmt of statements) {
        results.push(await stmt.all<T>());
      }
      return results;
    },
    async exec(query: string) {
      sqlite.exec(query);
      return { count: 1, duration: 0 };
    },
    withSession() {
      throw new Error("withSession is not implemented in test D1 shim");
    },
    async dump() {
      throw new Error("dump is not implemented in test D1 shim");
    },
  } as unknown as D1Database;
}

function loadMigrationSqlStatements(): string[] {
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const migrationsDir = resolve(currentDir, "../../db/src/migrations");
  const entries = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  const statements: string[] = [];
  for (const dir of entries) {
    const sqlPath = join(migrationsDir, dir, "migration.sql");
    const content = readFileSync(sqlPath, "utf8");
    for (const part of content.split("--> statement-breakpoint")) {
      const trimmed = part.trim();
      if (trimmed.length > 0) {
        statements.push(trimmed);
      }
    }
  }
  return statements;
}

const DEFAULT_TEST_USERS = [
  { id: "test-user-owner", name: "Owner Test", email: "owner@example.test" },
  { id: "test-user-other", name: "Other Test", email: "other@example.test" },
] as const;

export interface InMemoryTestDb {
  db: Database;
  close: () => void;
}

/**
 * Creates a real in-memory SQLite database wrapped in a D1 shim with all
 * Drizzle migrations applied. Seeds default ownership test users unless disabled.
 */
export async function createInMemoryTestDb(options?: {
  seedDefaultUsers?: boolean;
}): Promise<InMemoryTestDb> {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");

  for (const statement of loadMigrationSqlStatements()) {
    sqlite.exec(statement);
  }

  const db = createDb({ DB: createSqliteD1Shim(sqlite) });

  if (options?.seedDefaultUsers !== false) {
    for (const testUser of DEFAULT_TEST_USERS) {
      await db.insert(user).values({
        id: testUser.id,
        name: testUser.name,
        email: testUser.email,
        emailVerified: true,
      });
    }
  }

  return {
    db,
    close: () => sqlite.close(),
  };
}

export interface InMemoryDedupKv extends DedupKvStore {
  entries: Map<string, { value: string; ttlSeconds?: number }>;
  clear: () => void;
}

export function createInMemoryDedupKv(): InMemoryDedupKv {
  const entries = new Map<string, { value: string; ttlSeconds?: number }>();

  return {
    entries,
    async get(key: string) {
      return entries.get(key)?.value ?? null;
    },
    async put(key: string, value: string, options?: { expirationTtl?: number }) {
      entries.set(key, { value, ttlSeconds: options?.expirationTtl });
    },
    clear() {
      entries.clear();
    },
  };
}
