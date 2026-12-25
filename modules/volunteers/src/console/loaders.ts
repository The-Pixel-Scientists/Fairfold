// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each page reads from the API. Defined once, here, so useLoad reads
// again only when the page asks it to. A paged list's key is its filters as
// JSON, which stay in memory.

import { apiBasePath, call, upload } from '@pixel-scientists/domain/api';

import {
  addClaimReceipt,
  downloadClaimReceipt,
  getExpenseClaim,
  getVolunteer,
  getVolunteerFigures,
  getVolunteerOverview,
  getVolunteerRole,
  getVolunteerRoleChoices,
  countVolunteersToClear,
  getVolunteerSettings,
  getVolunteerShift,
  listExpenseClaims,
  listVolunteerApplications,
  listVolunteerEvidence,
  listVolunteerHours,
  listVolunteerRoles,
  listVolunteers,
  listVolunteerShifts,
  readPersonVolunteering,
} from '../contracts/index.ts';
import type {
  ApplicationQuery,
  ClaimQuery,
  EvidenceQuery,
  FiguresQuery,
  HoursQuery,
  ShiftQuery,
  VolunteerQuery,
} from '../contracts/index.ts';

export const uploadReceipt = (claimId: string, file: File) =>
  upload(addClaimReceipt, { params: { claimId } }, file);

/** Where a receipt opens, which the audit log records. */
export const receiptHref = (claimId: string, fileId: string): string =>
  `${apiBasePath}${downloadClaimReceipt.path
    .replace(':claimId', encodeURIComponent(claimId))
    .replace(':fileId', encodeURIComponent(fileId))}`;

export const loadOverview = () => call(getVolunteerOverview, {});

export const loadSettings = () => call(getVolunteerSettings, {});
export const countToClear = (years: number) =>
  call(countVolunteersToClear, { query: { years: String(years) } });

/**
 * The settings a list or form chooses from. Before volunteering is set up they are
 * only suggestions, which nothing can be filed under, so there is nothing to
 * choose. The Settings page shows the suggestions themselves.
 */
export async function loadInUse() {
  const settings = await loadSettings();
  return settings.setUp ? settings : { ...settings, stages: [], requirements: [], lists: [] };
}

export const loadRoles = () => call(listVolunteerRoles, {});

export const loadRole = (roleId: string) => call(getVolunteerRole, { params: { roleId } });

export const loadRoleChoices = () => call(getVolunteerRoleChoices, {});

/** A role with what it could choose from, for its form. */
export async function loadRoleForm(roleId: string) {
  const [role, choices] = await Promise.all([loadRole(roleId), loadRoleChoices()]);
  return { role, choices };
}

/** The roles and settings a list or form chooses between. */
export async function loadChoices() {
  const [{ roles }, settings] = await Promise.all([loadRoles(), loadInUse()]);
  return { roles, settings };
}

export type Choices = Awaited<ReturnType<typeof loadChoices>>;

/** A volunteer with the choices their page's dialogs offer. */
export async function loadVolunteerPage(volunteerId: string) {
  const [volunteer, choices] = await Promise.all([
    call(getVolunteer, { params: { volunteerId } }),
    loadChoices(),
  ]);
  return { volunteer, choices };
}

export const loadShift = (shiftId: string) => call(getVolunteerShift, { params: { shiftId } });

export async function loadClaimPage(claimId: string) {
  const [claim, settings] = await Promise.all([
    call(getExpenseClaim, { params: { claimId } }),
    loadInUse(),
  ]);
  return { claim, settings };
}

const after = (cursor: string | undefined) => (cursor === undefined ? {} : { cursor });

export const pageOfVolunteers = (key: string, cursor?: string) =>
  call(listVolunteers, { body: { ...(JSON.parse(key) as VolunteerQuery), ...after(cursor) } });

export const pageOfApplications = (key: string, cursor?: string) =>
  call(listVolunteerApplications, {
    query: { ...(JSON.parse(key) as ApplicationQuery), ...after(cursor) },
  });

export const pageOfEvidence = (key: string, cursor?: string) =>
  call(listVolunteerEvidence, {
    query: { ...(JSON.parse(key) as EvidenceQuery), ...after(cursor) },
  });

export const pageOfShifts = (key: string, cursor?: string) =>
  call(listVolunteerShifts, { query: { ...(JSON.parse(key) as ShiftQuery), ...after(cursor) } });

export const pageOfHours = (key: string, cursor?: string) =>
  call(listVolunteerHours, { query: { ...(JSON.parse(key) as HoursQuery), ...after(cursor) } });

export const pageOfClaims = (key: string, cursor?: string) =>
  call(listExpenseClaims, { query: { ...(JSON.parse(key) as ClaimQuery), ...after(cursor) } });

export const loadFigures = (key: string) =>
  call(getVolunteerFigures, { query: JSON.parse(key) as FiguresQuery });

export const loadPerson = (person: string) =>
  call(readPersonVolunteering, { query: { person } }).then(({ volunteer }) => volunteer);
