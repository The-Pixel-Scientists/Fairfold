// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each page reads from the API when it opens. Defined once, here, so
// useLoad reads again only when the page asks it to.

import { call } from '@pixel-scientists/domain/api';
import type { rejectionReasons } from '@pixel-scientists/domain/workflow';
import type { CustomValues } from '@pixel-scientists/domain/platform';
import type { OpenedAt } from '@pixel-scientists/ui/tool';

import {
  approveProgrammeCase,
  getEmailTemplates,
  getProgramme,
  getProgrammeArea,
  getProgrammeTerms,
  getProgrammeCase,
  getProgrammeFigures,
  getProgrammeFields,
  getProgrammeHistory,
  getReminderSetting,
  getRound,
  getRoundHistory,
  listProgrammes,
  listRounds,
  listProgrammeCaseChoices,
  listStages,
  rejectProgrammeCase,
  submitProgrammeCase,
  withdrawProgrammeCase,
  updateProgrammeFields,
} from '../../contracts/index.ts';
import type { ProgrammeCaseInput } from '../../contracts/index.ts';

export const loadProgrammes = () => call(listProgrammes, {});

/** What each programme has awarded and paid, for a member who may read grants; null otherwise. */
export const loadProgrammeFigures = (mayRead: boolean) =>
  mayRead ? call(getProgrammeFigures, {}) : Promise.resolve(null);

export const loadProgramme = (programmeId: string) =>
  call(getProgramme, { params: { programmeId } });

export const loadProgrammeFields = (programmeId: string) =>
  call(getProgrammeFields, { params: { programmeId } });

export const saveProgrammeFields = (programmeId: string, values: CustomValues, options: OpenedAt) =>
  call(updateProgrammeFields, { params: { programmeId }, body: { values } }, options);

export const loadRounds = (programmeId: string) => call(listRounds, { params: { programmeId } });

export const loadEmails = (programmeId: string) =>
  call(getEmailTemplates, { params: { programmeId } });

export const loadProgrammeHistory = (programmeId: string) =>
  call(getProgrammeHistory, { params: { programmeId } });

export const loadRoundHistory = (roundId: string) => call(getRoundHistory, { params: { roundId } });

export const loadReminders = (roundId: string) => call(getReminderSetting, { params: { roundId } });

/** A round with the programme it belongs to and its stages, and when any of them last changed. */
export async function loadRound(roundId: string) {
  const round = await call(getRound, { params: { roundId } });
  const [programme, { stages, updatedAt: stagesChangedAt }] = await Promise.all([
    call(getProgramme, { params: { programmeId: round.programmeId } }),
    call(listStages, { params: { roundId } }),
  ]);
  return { round, programme, stages, stagesChangedAt };
}

/** A programme with its outcome email templates. */
export async function loadEmailPage(programmeId: string) {
  const [programme, templates] = await Promise.all([
    call(getProgramme, { params: { programmeId } }),
    call(getEmailTemplates, { params: { programmeId } }),
  ]);
  return { programme, templates };
}

export const loadProgrammeArea = (programmeId: string) =>
  call(getProgrammeArea, { params: { programmeId } });

/** A programme and where it funds, for the area's own page. */
export async function loadAreaPage(programmeId: string) {
  const [programme, area] = await Promise.all([
    call(getProgramme, { params: { programmeId } }),
    loadProgrammeArea(programmeId),
  ]);
  return { programme, area };
}

export const loadProgrammeTerms = (programmeId: string) =>
  call(getProgrammeTerms, { params: { programmeId } });

/** A programme and its standard terms, for the terms' own page. */
export async function loadTermsPage(programmeId: string) {
  const [programme, terms] = await Promise.all([
    call(getProgramme, { params: { programmeId } }),
    loadProgrammeTerms(programmeId),
  ]);
  return { programme, terms };
}

export const loadProgrammeCase = (programmeId: string) =>
  call(getProgrammeCase, { params: { programmeId } });

/** A programme, its case and who and what the case can name, for the case's own page. */
export async function loadCasePage(programmeId: string) {
  const [programme, programmeCase, choices] = await Promise.all([
    call(getProgramme, { params: { programmeId } }),
    call(getProgrammeCase, { params: { programmeId } }),
    call(listProgrammeCaseChoices, {}),
  ]);
  return { programme, programmeCase, choices };
}

/** Moves a case on: put it forward, withdraw it, or approve it. */
export function actOnCase(programmeId: string, action: 'submit' | 'withdraw' | 'approve') {
  const route = {
    submit: submitProgrammeCase,
    withdraw: withdrawProgrammeCase,
    approve: approveProgrammeCase,
  }[action];
  return call(route, { params: { programmeId } });
}

export const rejectCase = (programmeId: string, reasonCode: (typeof rejectionReasons)[number]) =>
  call(rejectProgrammeCase, { params: { programmeId }, body: { reasonCode } });

export type { ProgrammeCaseInput };
