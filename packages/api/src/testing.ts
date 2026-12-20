import type { Session } from "@Juryrigg/auth";
import type { Database } from "@Juryrigg/db";
import {
  createRouterClient,
  ORPCError,
  type AnyRouter,
  type InferRouterInitialContext,
  type RouterClient,
} from "@orpc/server";
import { expect } from "vite-plus/test";

import type { Context } from "./context";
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
  };

  return createRouterClient(router, {
    context: context as InferRouterInitialContext<TRouter>,
  });
}

export type CreateOwnershipTestClientsOptions<TRouter extends AnyRouter = AppRouter> = {
  db?: Database;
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
    ownerClient: createTestClient({ db, session: ownerSession, router: options.router }),
    otherClient: createTestClient({ db, session: otherSession, router: options.router }),
    anonymousClient: createTestClient({ db, session: null, router: options.router }),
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
