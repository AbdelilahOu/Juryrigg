import { defineRelations } from "drizzle-orm";

import * as schema from "./schema";

export const relations = defineRelations(schema, (r) => ({
  user: {
    sessions: r.many.session({
      from: r.user.id,
      to: r.session.userId,
    }),
    accounts: r.many.account({
      from: r.user.id,
      to: r.account.userId,
    }),
    serviceMappings: r.many.serviceMappings({
      from: r.user.id,
      to: r.serviceMappings.userId,
    }),
    incidents: r.many.incidents({
      from: r.user.id,
      to: r.incidents.userId,
    }),
    userPolicy: r.one.userPolicies({
      from: r.user.id,
      to: r.userPolicies.userId,
      optional: true,
    }),
  },
  session: {
    user: r.one.user({
      from: r.session.userId,
      to: r.user.id,
    }),
  },
  account: {
    user: r.one.user({
      from: r.account.userId,
      to: r.user.id,
    }),
  },
  serviceMappings: {
    user: r.one.user({
      from: r.serviceMappings.userId,
      to: r.user.id,
    }),
    incidents: r.many.incidents({
      from: r.serviceMappings.id,
      to: r.incidents.serviceMappingId,
    }),
  },
  incidents: {
    user: r.one.user({
      from: r.incidents.userId,
      to: r.user.id,
    }),
    serviceMapping: r.one.serviceMappings({
      from: r.incidents.serviceMappingId,
      to: r.serviceMappings.id,
      optional: true,
    }),
    incidentDiagnoses: r.many.incidentDiagnoses({
      from: r.incidents.id,
      to: r.incidentDiagnoses.incidentId,
    }),
  },
  incidentDiagnoses: {
    incident: r.one.incidents({
      from: r.incidentDiagnoses.incidentId,
      to: r.incidents.id,
    }),
  },
  userPolicies: {
    user: r.one.user({
      from: r.userPolicies.userId,
      to: r.user.id,
    }),
  },
}));
