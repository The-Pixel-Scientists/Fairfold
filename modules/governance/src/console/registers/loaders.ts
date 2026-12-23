// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the registers' pages read. A list is read by its address's own text,
// so it reloads when a filter changes and not otherwise.

import { call } from '@pixel-scientists/domain/api';

import {
  getIncident,
  getPolicy,
  getRegisterSettings,
  getRisk,
  incidentQuerySchema,
  listIncidentChoices,
  listIncidents,
  listPolicies,
  listPolicyChoices,
  listPolicyDecisions,
  listRiskChoices,
  listRisks,
  policyQuerySchema,
  riskQuerySchema,
} from '../../contracts/index.ts';

const parsed = (search: string) => Object.fromEntries(new URLSearchParams(search));

export function loadRisks(search: string) {
  const query = riskQuerySchema.safeParse(parsed(search));
  return call(listRisks, { query: query.success ? query.data : {} });
}

export const loadRisk = (riskId: string) => call(getRisk, { params: { riskId } });
export const loadRiskChoices = () => call(listRiskChoices, {});

export function loadPolicies(search: string) {
  const query = policyQuerySchema.safeParse(parsed(search));
  return call(listPolicies, { query: query.success ? query.data : {} });
}

export const loadPolicy = (policyId: string) => call(getPolicy, { params: { policyId } });
export const loadPolicyChoices = () => call(listPolicyChoices, {});
export const loadPolicyDecisions = (policyId: string) =>
  call(listPolicyDecisions, { params: { policyId } });

export function loadIncidents(search: string) {
  const query = incidentQuerySchema.safeParse(parsed(search));
  return call(listIncidents, { query: query.success ? query.data : {} });
}

export const loadIncident = (incidentId: string) => call(getIncident, { params: { incidentId } });
export const loadIncidentChoices = () => call(listIncidentChoices, {});

export const loadSettings = () => call(getRegisterSettings, {});
