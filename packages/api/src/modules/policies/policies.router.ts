import { protectedProcedure } from "../../index";
import { updateUserPolicyInputSchema, userPolicyOutputSchema } from "./policies.schemas";
import { getUserPolicy, upsertUserPolicy } from "./policies.service";

export const policiesRouter = {
  get: protectedProcedure.output(userPolicyOutputSchema).handler(({ context }) => {
    return getUserPolicy(context.db, context.session.user.id);
  }),

  update: protectedProcedure
    .input(updateUserPolicyInputSchema)
    .output(userPolicyOutputSchema)
    .handler(({ context, input }) => {
      return upsertUserPolicy(context.db, context.session.user.id, input);
    }),
};
