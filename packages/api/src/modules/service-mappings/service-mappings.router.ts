import { protectedProcedure } from "../../index";
import {
  createServiceMappingInputSchema,
  deleteServiceMappingInputSchema,
  deleteServiceMappingOutputSchema,
  listGitHubReposInputSchema,
  listGitHubReposOutputSchema,
  listServiceMappingsInputSchema,
  serviceMappingOutputSchema,
  updateServiceMappingInputSchema,
} from "./service-mappings.schemas";
import {
  createServiceMapping,
  deleteServiceMapping,
  listGitHubRepositories,
  listServiceMappings,
  updateServiceMapping,
} from "./service-mappings.service";

export const serviceMappingsRouter = {
  listGitHubRepos: protectedProcedure
    .input(listGitHubReposInputSchema)
    .output(listGitHubReposOutputSchema)
    .handler(({ context, input }) => {
      return listGitHubRepositories(context.githubRepos, input);
    }),

  list: protectedProcedure
    .input(listServiceMappingsInputSchema)
    .output(serviceMappingOutputSchema.array())
    .handler(({ context, input }) => {
      return listServiceMappings(context.db, context.session.user.id, input);
    }),

  create: protectedProcedure
    .input(createServiceMappingInputSchema)
    .output(serviceMappingOutputSchema)
    .handler(({ context, input }) => {
      return createServiceMapping(context.db, context.session.user.id, input);
    }),

  update: protectedProcedure
    .input(updateServiceMappingInputSchema)
    .output(serviceMappingOutputSchema)
    .handler(({ context, input }) => {
      return updateServiceMapping(context.db, context.session.user.id, input);
    }),

  delete: protectedProcedure
    .input(deleteServiceMappingInputSchema)
    .output(deleteServiceMappingOutputSchema)
    .handler(({ context, input }) => {
      return deleteServiceMapping(context.db, context.session.user.id, input);
    }),
};
