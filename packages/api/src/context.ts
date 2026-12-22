import type { Session } from "@Juryrigg/auth";
import type { Database } from "@Juryrigg/db";

import type { GitHubRepositoriesPort } from "./modules/service-mappings/service-mappings.ports";

export type Context = {
  session: Session | null;
  db: Database;
  githubRepos?: GitHubRepositoriesPort;
};
