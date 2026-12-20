import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Miniflare } from "miniflare";

import { createDb, type Database } from "./index";

const DEFAULT_MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "migrations");
const STATEMENT_BREAKPOINT = "--> statement-breakpoint";

export type TestDatabase = {
  db: Database;
  d1: D1Database;
  mf: Miniflare;
  appliedMigrations: string[];
  dispose: () => Promise<void>;
};

export type CreateTestDbOptions = {
  migrationsDir?: string;
};

function discoverMigrationFiles(migrationsDir: string): Array<{ name: string; path: string }> {
  const entries = readdirSync(migrationsDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const files: Array<{ name: string; path: string }> = [];

  for (const entry of entries) {
    if (entry.isDirectory()) {
      const migrationPath = join(migrationsDir, entry.name, "migration.sql");
      try {
        readFileSync(migrationPath, "utf8");
        files.push({ name: entry.name, path: migrationPath });
      } catch {
        // Ignore subdirectories that do not contain a Drizzle migration.sql file.
      }
    } else if (entry.isFile() && entry.name.endsWith(".sql")) {
      files.push({ name: entry.name, path: join(migrationsDir, entry.name) });
    }
  }

  return files;
}

function splitSqlStatements(sql: string): string[] {
  return sql
    .split(STATEMENT_BREAKPOINT)
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
}

/**
 * Creates an isolated, in-memory Cloudflare D1 database powered by Miniflare
 * and replays all generated Drizzle SQL migrations from `packages/db/src/migrations`.
 */
export async function createTestDb(options: CreateTestDbOptions = {}): Promise<TestDatabase> {
  const migrationsDir = options.migrationsDir ?? DEFAULT_MIGRATIONS_DIR;

  const mf = new Miniflare({
    workers: [
      {
        config: {
          name: "test-db-worker",
          compatibilityDate: "2026-01-01",
          manifest: {
            mainModule: "index.js",
            modules: {
              "index.js": {
                type: "esm",
                contents:
                  "export default { fetch() { return new Response(null, { status: 404 }); } };",
              },
            },
          },
          env: {
            DB: {
              type: "d1",
              id: "test-db",
            },
          },
        },
      },
    ],
  });

  try {
    const d1 = (await mf.getD1Database("DB")) as unknown as D1Database;
    const migrationFiles = discoverMigrationFiles(migrationsDir);
    const appliedMigrations: string[] = [];

    for (const migration of migrationFiles) {
      const sql = readFileSync(migration.path, "utf8");
      const statements = splitSqlStatements(sql);
      for (const statement of statements) {
        await d1.prepare(statement).run();
      }
      appliedMigrations.push(migration.name);
    }

    const db = createDb({ DB: d1 });

    return {
      db,
      d1,
      mf,
      appliedMigrations,
      dispose: async () => {
        await mf.dispose();
      },
    };
  } catch (error) {
    await mf.dispose();
    throw error;
  }
}
