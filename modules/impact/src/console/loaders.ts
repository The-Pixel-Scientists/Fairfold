// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each page reads from the API. Defined once, here, so useLoad reads
// again only when the page asks it to.

import { call } from '@pixel-scientists/domain/api';
import { listSubmissions } from '@pixel-scientists/grants/contracts';
import type { SubmissionPage } from '@pixel-scientists/grants/contracts';

import {
  exportFrameworkRollup,
  exportResults,
  getFramework,
  getFrameworkRollup,
  getFrameworkSummary,
  getResult,
  listFrameworks,
  listIndicatorGrants,
  listLearningNotes,
  listProgrammeChoices,
  listResults,
  listTargets,
} from '../contracts/index.ts';

export const loadFrameworks = () => call(listFrameworks, {});

export const loadFramework = (frameworkId: string) =>
  call(getFramework, { params: { frameworkId } });

/** Each indicator's progress, for one programme's results and targets or, with none chosen, for all of them. */
export const loadSummary = (frameworkId: string, programmeId = '') =>
  call(getFrameworkSummary, {
    params: { frameworkId },
    query: programmeId === '' ? {} : { programmeId },
  });

export const loadResult = (resultId: string) => call(getResult, { params: { resultId } });

/** A page of results, latest period first, for one indicator or all, and one programme or all. */
export const loadResults = (
  frameworkId: string,
  indicatorId: string,
  programmeId: string,
  cursor: string | null,
) =>
  call(listResults, {
    query: {
      frameworkId,
      ...(indicatorId === '' ? {} : { indicatorId }),
      ...(programmeId === '' ? {} : { programmeId }),
      ...(cursor === null ? {} : { cursor }),
    },
  });

/** The most applications the grant list offers for one programme. */
/** Every result the results section shows, as a CSV file the server builds. */
export const exportTheResults = (frameworkId: string, indicatorId: string, programmeId: string) =>
  call(exportResults, {
    query: {
      frameworkId,
      ...(indicatorId === '' ? {} : { indicatorId }),
      ...(programmeId === '' ? {} : { programmeId }),
    },
  });

/** The roll-up the page shows, as a CSV file the server builds. */
export const exportTheRollup = (frameworkId: string, programmeId: string) =>
  call(exportFrameworkRollup, {
    params: { frameworkId },
    query: programmeId === '' ? {} : { programmeId },
  });

export const MAX_GRANT_CHOICES = 200;

export interface GrantChoice {
  readonly id: string;
  readonly label: string;
}

/**
 * A programme's submitted applications, the latest first, for choosing the
 * grant a reported figure is for. Read through grants' own route, so only a
 * member who may read applications gets them. `more` says the programme has
 * more than the list holds.
 */
export async function loadGrantChoices(
  programmeId: string,
): Promise<{ grants: GrantChoice[]; more: boolean }> {
  const grants: GrantChoice[] = [];
  let cursor: string | null = null;
  do {
    const page: SubmissionPage = await call(listSubmissions, {
      query: { programmeId, status: 'submitted', ...(cursor === null ? {} : { cursor }) },
    });
    for (const submission of page.submissions) {
      grants.push({
        id: submission.id,
        label: `${submission.organisation.name}, ${submission.round.title}`,
      });
    }
    cursor = page.nextCursor;
  } while (cursor !== null && grants.length < MAX_GRANT_CHOICES);
  return { grants: grants.slice(0, MAX_GRANT_CHOICES), more: cursor !== null };
}

/** A framework with its progress, targets and learning notes, and the programmes they may be for. Results load on their own. */
export async function loadFrameworkPage(frameworkId: string, programmeId = '') {
  const [framework, summary, { targets }, { notes }, { programmes }] = await Promise.all([
    loadFramework(frameworkId),
    loadSummary(frameworkId, programmeId),
    call(listTargets, { params: { frameworkId } }),
    call(listLearningNotes, { params: { frameworkId } }),
    call(listProgrammeChoices, {}),
  ]);
  return { framework, summary, targets, notes, programmes };
}

export type FrameworkPageData = Awaited<ReturnType<typeof loadFrameworkPage>>;

/** Each indicator rolled up by programme and by period, for one programme's results or all. */
export const loadRollup = (frameworkId: string, programmeId = '') =>
  call(getFrameworkRollup, {
    params: { frameworkId },
    query: programmeId === '' ? {} : { programmeId },
  });

/** The roll-up page: the framework, the programmes to choose from and the roll-up for all. */
export async function loadRollupPage(frameworkId: string) {
  const [framework, rollup, { programmes }] = await Promise.all([
    loadFramework(frameworkId),
    loadRollup(frameworkId),
    call(listProgrammeChoices, {}),
  ]);
  return { framework, rollup, programmes };
}

export type RollupPageData = Awaited<ReturnType<typeof loadRollupPage>>;

/**
 * The grants behind one indicator. The key is the framework, the indicator
 * and the programme (or nothing) joined by spaces, so useLoad reads again
 * only when one of them changes.
 */
export const loadIndicatorGrants = (key: string) => {
  const [frameworkId = '', indicatorId = '', programmeId = ''] = key.split(' ');
  return call(listIndicatorGrants, {
    params: { frameworkId },
    query: { indicatorId, ...(programmeId === '' ? {} : { programmeId }) },
  });
};
