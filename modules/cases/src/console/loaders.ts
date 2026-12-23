// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';

import { getCaseLists, getCaseOptions } from '../contracts/index.ts';

/** The organisation's lists, and what a form about a case offers. */
export async function loadChoices() {
  const [{ lists }, options] = await Promise.all([
    call(getCaseLists, {}),
    call(getCaseOptions, {}),
  ]);
  return { lists, options };
}

export type Choices = Awaited<ReturnType<typeof loadChoices>>;

export const loadLists = async () => (await call(getCaseLists, {})).lists;
