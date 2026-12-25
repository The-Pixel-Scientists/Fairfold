// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each page reads from the API. A record the member may not see reads
// the same as one that is not there, so the page cannot say which it is.

import { apiBasePath, call, ProblemError, upload } from '@pixel-scientists/domain/api';
import { searchTerm } from '@pixel-scientists/domain/platform/search';
import { keepingOthers } from '@pixel-scientists/ui/tool';
import type { OpenedAt } from '@pixel-scientists/ui/tool';

import {
  addOrganisationIncome,
  getApplicationRisk,
  getOrganisationRisk,
  getRiskSettings,
  listChecks,
  rateOrganisation,
  setRiskSettings,
  createChecklist,
  createVisit,
  decideScreeningMatch,
  dismissDuplicateFlag,
  getChecklist,
  getChecklistResponse,
  getScreeningMatch,
  getVisit,
  getVisitChoices,
  listApplicationChecklists,
  listApplicationDuplicateFlags,
  listChecklists,
  listSharedBankDetails,
  listVisits,
  publishChecklistVersion,
  saveChecklistResponse,
  updateVisit,
  uploadChecklistFile,
  uploadVisitFile,
  linkLookupOfficer,
  listLookupOfficers,
  listOrganisationLookups,
  listScreeningMatches,
  refreshOrganisationLookup,
} from '../contracts/index.ts';
import type {
  CheckStatus,
  IncomeInput,
  RiskRating,
  RiskSettings,
  RiskSettingsInput,
  ChecklistInput,
  ChecklistResponseInput,
  MatchQuery,
  Registry,
  VisitInput,
  VisitUpdate,
} from '../contracts/index.ts';

export const NOT_FOUND = { state: 'not_found' } as const;

export const loadLookups = (organisationId: string) =>
  call(listOrganisationLookups, { params: { organisationId } });

export const loadOfficers = (snapshotId: string) =>
  call(listLookupOfficers, { params: { snapshotId } });

/** Links a register's officer to the person in your records they are. */
export const linkOfficer = (officerId: string, personId: string) =>
  call(linkLookupOfficer, { params: { officerId }, body: { personId } });

/** Retrying with the key a failure gave sends the same request once, not twice. */
export const refreshLookup = (
  organisationId: string,
  registry: Registry,
  idempotencyKey?: string,
) =>
  call(
    refreshOrganisationLookup,
    { params: { organisationId }, body: { registry } },
    idempotencyKey === undefined ? {} : { idempotencyKey },
  );

export const loadMatches = (query: MatchQuery) => call(listScreeningMatches, { query });

export async function loadMatch(matchId: string) {
  try {
    return await call(getScreeningMatch, { params: { matchId } });
  } catch (error) {
    if (error instanceof ProblemError && (error.status === 403 || error.status === 404)) {
      return NOT_FOUND;
    }
    throw error;
  }
}

/** The body holds an outcome and a reason, and nothing else: the member comes from the session. */
export const decideMatch = (matchId: string, body: { outcome: string; reason: string }) =>
  call(decideScreeningMatch, { params: { matchId }, body });

/** Dismisses a duplicate flag with a reason, answering the flag as dismissed. */
export const dismissFlag = (flagId: string, reason: string) =>
  call(dismissDuplicateFlag, { params: { flagId }, body: { reason } });

export const loadFlags = (applicationId: string) =>
  call(listApplicationDuplicateFlags, { params: { applicationId } });

/** Payees with one bank account, newest first. */
export const loadSharedDetails = () => call(listSharedBankDetails, {});

export const loadChecklists = () => call(listChecklists, {});

export const loadChecklist = (checklistId: string) =>
  call(getChecklist, { params: { checklistId } });

/** Create and publish send the checklist and nothing about who made it; a retry reuses the key. */
export const saveChecklist = (
  checklistId: string | null,
  body: ChecklistInput,
  idempotencyKey?: string,
) => {
  const options = idempotencyKey === undefined ? {} : { idempotencyKey };
  return checklistId === null
    ? call(createChecklist, { body }, options)
    : call(publishChecklistVersion, { params: { checklistId }, body }, options);
};

export const loadApplicationChecklists = (applicationId: string) =>
  call(listApplicationChecklists, { params: { applicationId } });

export const loadResponse = (key: { applicationId: string; checklistId: string }) =>
  call(getChecklistResponse, { params: key });

export const saveResponse = (
  params: { applicationId: string; checklistId: string },
  body: ChecklistResponseInput,
) => call(saveChecklistResponse, { params, body });

export const loadVisits = (query: {
  cursor?: string;
  organisationId?: string;
  from?: string;
  to?: string;
}) => call(listVisits, { query });

export async function loadVisit(visitId: string) {
  try {
    return await call(getVisit, { params: { visitId } });
  } catch (error) {
    if (error instanceof ProblemError && (error.status === 403 || error.status === 404)) {
      return NOT_FOUND;
    }
    throw error;
  }
}

/** The staff who may go on a visit, and the checklists one may use. */
export const loadVisitChoices = () => call(getVisitChoices, {});

export const recordVisit = (body: VisitInput, idempotencyKey?: string) =>
  call(createVisit, { body }, idempotencyKey === undefined ? {} : { idempotencyKey });

export const changeVisit = (visitId: string, body: VisitUpdate, options: OpenedAt) =>
  call(updateVisit, { params: { visitId }, body }, options);

/** Organisations, people and applications by name, from the platform search. The term stays in the body. */
export async function findRecords(term: string, module: 'party' | 'grants', kind: string) {
  const found = await call(searchTerm, { body: { term, modules: [module] } });
  if (found.audience !== 'staff') return [];
  return found.groups.flatMap((group) => group.results).filter((result) => result.kind === kind);
}

/** The funder's risk rules and country list. */
export const loadRiskSettings = () => call(getRiskSettings, {});

/** Changes the parts given, and keeps what a colleague has changed since `settings` was read. */
export const saveRiskSettings = keepingOthers<RiskSettings, RiskSettingsInput>({
  load: loadRiskSettings,
  input: (settings) => ({
    countryFlagAt: settings.countryFlagAt,
    countryAction: settings.countryAction,
    countrySource: settings.countrySource,
    countries: settings.countries,
    sizePercent: settings.sizePercent,
    sizeAction: settings.sizeAction,
    reportsShown: settings.reportsShown,
    checkValidMonths: settings.checkValidMonths,
    checkWarningDays: settings.checkWarningDays,
  }),
  send: (body, options) => call(setRiskSettings, { body }, options),
});

export const loadApplicationRisk = (applicationId: string) =>
  call(getApplicationRisk, { params: { applicationId } });

export const loadOrganisationRisk = (organisationId: string) =>
  call(getOrganisationRisk, { params: { organisationId } });

export const enterIncome = (organisationId: string, body: IncomeInput) =>
  call(addOrganisationIncome, { params: { organisationId }, body });

export const rate = (organisationId: string, rating: RiskRating) =>
  call(rateOrganisation, { params: { organisationId }, body: { rating } });

export const loadCheckQueue = (status?: CheckStatus) =>
  call(listChecks, { query: status === undefined ? {} : { status } });

/** One organisation's checks, those running out first. */
export const loadOrganisationChecks = (organisationId: string) =>
  call(listChecks, { query: { organisationId } });

/**
 * What the organisation's due diligence page shows beside the registers:
 * its risk, checks and visits, each read only by a member who may, or the
 * page for a missing record when the organisation is not the funder's.
 */
export async function loadOrganisationRecord(
  organisationId: string,
  can: { checks: boolean; visits: boolean },
) {
  try {
    const [risk, checks, visits] = await Promise.all([
      can.checks ? loadOrganisationRisk(organisationId) : null,
      can.checks ? loadOrganisationChecks(organisationId) : null,
      can.visits ? loadVisits({ organisationId }) : null,
    ]);
    return { risk, checks, visits };
  } catch (error) {
    if (error instanceof ProblemError && error.status === 404) return NOT_FOUND;
    throw error;
  }
}

/** The local date `days` from today, as `YYYY-MM-DD`. */
export function dayFromToday(days: number, now: Date = new Date()): string {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${String(day.getFullYear())}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

/** How far ahead the overview looks for visits, and how far back for visits still to write up. */
export const VISITS_AHEAD = 90;

/** What waits across screening, checks and visits (#243), each part only for a member who may see it. */
export async function loadOverview(can: {
  screening: boolean;
  checks: boolean;
  visits: boolean;
  duplicates: boolean;
}) {
  const today = dayFromToday(0);
  const [matches, checks, ahead, behind, shared] = await Promise.all([
    can.screening ? call(listScreeningMatches, { query: { status: 'open' } }) : null,
    can.checks ? call(listChecks, { query: { status: 'expiring' } }) : null,
    can.visits
      ? call(listVisits, { query: { from: today, to: dayFromToday(VISITS_AHEAD) } })
      : null,
    can.visits
      ? call(listVisits, { query: { from: dayFromToday(-VISITS_AHEAD), to: dayFromToday(-1) } })
      : null,
    can.duplicates ? loadSharedDetails() : null,
  ]);
  return {
    today,
    matches:
      matches === null ? null : { open: matches.matches.length, more: matches.nextCursor !== null },
    checks,
    shared:
      shared === null
        ? null
        : {
            open: shared.pairs.filter(({ flag }) => flag.dismissal === null).length,
            more: shared.truncated,
          },
    upcoming:
      ahead === null
        ? null
        : ahead.visits
            .filter((visit) => visit.planned)
            .toSorted((a, b) => a.visitedOn.localeCompare(b.visitedOn)),
    unwritten: behind === null ? null : behind.visits.filter((visit) => visit.planned),
  };
}

export type Overview = Awaited<ReturnType<typeof loadOverview>>;

/** Uploads a file for a visit's evidence; saving the visit links it. */
export const sendVisitFile = (file: File) => upload(uploadVisitFile, {}, file);

/** Uploads a file to answer a checklist's file question; saving the answers links it. */
export const sendChecklistFile = (file: File) => upload(uploadChecklistFile, {}, file);

/** Where a visit's saved evidence file downloads from. */
export const visitFileHref = (visitId: string, fileId: string) =>
  `${apiBasePath}/console/visits/${visitId}/evidence/${fileId}`;

/** Where a saved checklist answer's file downloads from. */
export const checklistFileHref = (
  key: { applicationId: string; checklistId: string },
  fileId: string,
) =>
  `${apiBasePath}/console/applications/${key.applicationId}/checklists/${key.checklistId}/files/${fileId}`;
