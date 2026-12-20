import { protectedProcedure } from "../../index";
import {
  createServiceMappingInputSchema,
  deleteServiceMappingInputSchema,
  deleteServiceMappingOutputSchema,
  listServiceMappingsInputSchema,
  serviceMappingOutputSchema,
  updateServiceMappingInputSchema,
} from "./service-mappings.schemas";
import {
  createServiceMapping,
  deleteServiceMapping,
  listServiceMappings,
  updateServiceMapping,
} from "./service-mappings.service";

export const serviceMappingsRouter = {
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
