import type { RouterClient } from "@orpc/server";

import { protectedProcedure, publicProcedure } from "../index";
import { incidentsRouter } from "../modules/incidents/incidents.router";
import { policiesRouter } from "../modules/policies/policies.router";
import { quotasRouter } from "../modules/quotas/quotas.router";
import { serviceMappingsRouter } from "../modules/service-mappings/service-mappings.router";

export const appRouter = {
  healthCheck: publicProcedure.handler(() => {
    return "OK";
  }),
  privateData: protectedProcedure.handler(({ context }) => {
    return {
      message: "This is private",
      user: context.session?.user,
    };
  }),
  serviceMappings: serviceMappingsRouter,
  incidents: incidentsRouter,
  policies: policiesRouter,
  quotas: quotasRouter,
};
export type AppRouter = typeof appRouter;
export type AppRouterClient = RouterClient<typeof appRouter>;
