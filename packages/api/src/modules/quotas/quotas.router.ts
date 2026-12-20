import { protectedProcedure } from "../../index";
import { quotaSummaryOutputSchema } from "./quotas.schemas";
import { getUserQuotaSummary } from "./quotas.service";

export const quotasRouter = {
  summary: protectedProcedure.output(quotaSummaryOutputSchema).handler(({ context }) => {
    return getUserQuotaSummary(context.db, context.session.user.id);
  }),
};
