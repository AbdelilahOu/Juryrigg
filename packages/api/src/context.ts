import type { Session } from "@Juryrigg/auth";
import type { Database } from "@Juryrigg/db";

export type Context = {
  session: Session | null;
  db: Database;
};
