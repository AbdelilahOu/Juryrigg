import { protectedProcedure } from "../../index";
import {
  dismissIncidentInputSchema,
  getIncidentByIdInputSchema,
  getIncidentWithDiagnosesInputSchema,
  incidentOutputSchema,
  incidentWithDiagnosesOutputSchema,
  listIncidentsInputSchema,
} from "./incidents.schemas";
import {
  dismissIncident,
  getIncidentById,
  getIncidentWithDiagnoses,
  listIncidents,
} from "./incidents.service";

export const incidentsRouter = {
  list: protectedProcedure
    .input(listIncidentsInputSchema)
    .output(incidentOutputSchema.array())
    .handler(({ context, input }) => {
      return listIncidents(context.db, context.session.user.id, input);
    }),

  getById: protectedProcedure
    .input(getIncidentByIdInputSchema)
    .output(incidentOutputSchema)
    .handler(({ context, input }) => {
      return getIncidentById(context.db, context.session.user.id, input);
    }),

  getWithDiagnoses: protectedProcedure
    .input(getIncidentWithDiagnosesInputSchema)
    .output(incidentWithDiagnosesOutputSchema)
    .handler(({ context, input }) => {
      return getIncidentWithDiagnoses(context.db, context.session.user.id, input);
    }),

  dismiss: protectedProcedure
    .input(dismissIncidentInputSchema)
    .output(incidentOutputSchema)
    .handler(({ context, input }) => {
      return dismissIncident(context.db, context.session.user.id, input);
    }),
};
