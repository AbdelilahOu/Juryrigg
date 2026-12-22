import type { Context as ApiContext } from "@Juryrigg/api/context";
import type { Context as HonoContext } from "hono";

import { ENV } from "./env.server";
import { createGitHubAdapter } from "./github";
import { createAuth, getDb } from "./services";

export type CreateContextOptions = {
  context: HonoContext;
};

export async function createContext({ context }: CreateContextOptions): Promise<ApiContext> {
  const db = await getDb();
  const session = await (
    await createAuth(db)
  ).api.getSession({
    headers: context.req.raw.headers,
  });
  return {
    db,
    session,
    githubRepos: createGitHubAdapter({ token: ENV.GITHUB_TOKEN }),
  };
}

export type Context = Awaited<ReturnType<typeof createContext>>;
