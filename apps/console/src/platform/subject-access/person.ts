// SPDX-License-Identifier: AGPL-3.0-or-later

import { getPerson } from '@pixel-scientists/party/contracts';

import { callApi } from '../../api.ts';
import { isNotFound } from './common.tsx';

export type PersonRead =
  /** Their name, or their email address until they have one. */
  | { status: 'found'; name: string }
  /** Already erased: the record is there and holds nothing. */
  | { status: 'gone' }
  | { status: 'notFound' };

/** Reads the person to be named on the page. */
export async function loadPerson(personId: string): Promise<PersonRead> {
  try {
    const { givenName, familyName, email } = await callApi(getPerson, { params: { personId } });
    const name = [givenName, familyName].filter(Boolean).join(' ') || email;
    return name === null ? { status: 'gone' } : { status: 'found', name };
  } catch (error) {
    if (isNotFound(error)) return { status: 'notFound' };
    throw error;
  }
}
