import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { incidents } from "./incidents";

export const diagnosisConfidences = ["low", "medium", "high"] as const;
export type DiagnosisConfidence = (typeof diagnosisConfidences)[number];

export const incidentDiagnoses = sqliteTable(
  "incident_diagnoses",
  {
    id: text("id").primaryKey(),
    incidentId: text("incident_id")
      .notNull()
      .references(() => incidents.id, { onDelete: "cascade" }),
    isCodeBug: integer("is_code_bug", { mode: "boolean" }).notNull(),
    confidence: text("confidence", { enum: diagnosisConfidences }).notNull(),
    reasoning: text("reasoning").notNull(),
    summary: text("summary"),
    unifiedDiff: text("unified_diff"),
    affectedFilesJson: text("affected_files_json").default("[]").notNull(),
    filesReadCount: integer("files_read_count").default(0).notNull(),
    model: text("model").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    index("incident_diagnoses_incidentId_idx").on(table.incidentId),
    index("incident_diagnoses_createdAt_idx").on(table.createdAt),
  ],
);

export type IncidentDiagnosis = typeof incidentDiagnoses.$inferSelect;
export type NewIncidentDiagnosis = typeof incidentDiagnoses.$inferInsert;
